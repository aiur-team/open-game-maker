import type { WorkFacts, WorkRef } from '@ogm/contracts';

import { OutcomeUnknownError, type GitHubRequest } from '../github/issues.js';
import type { WorkEventLog } from './events.js';

const MAX_PAGES = 10;
export const SOURCE_LABEL = 'source:app';

type Json = Record<string, unknown>;
export const record = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};

export function split(ref: { repo: string }) {
  const [owner, repo, extra] = ref.repo.split('/');
  if (!owner || !repo || extra !== undefined) throw new TypeError(`Invalid GitHub repository: ${ref.repo}`);
  return { owner, repo };
}

async function* pages(request: GitHubRequest, route: string, parameters: Json): AsyncGenerator<Json> {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = (await request(route, { ...parameters, per_page: 100, page })).data;
    if (!Array.isArray(data)) return;
    for (const item of data) yield record(item);
    if (data.length < 100) return;
  }
}

export async function findFiled(request: GitHubRequest, repo: string, marker: string): Promise<WorkRef | null> {
  const route = 'GET /repos/{owner}/{repo}/issues';
  const query = { ...split({ repo }), labels: SOURCE_LABEL, state: 'all', sort: 'created', direction: 'desc' };
  for await (const issue of pages(request, route, query)) {
    if (issue.pull_request !== undefined || typeof issue.number !== 'number') continue;
    if (typeof issue.body === 'string' && issue.body.includes(marker)) return { repo, issue: issue.number };
  }
  return null;
}

export async function hasComment(request: GitHubRequest, ref: WorkRef, marker: string): Promise<boolean> {
  const route = 'GET /repos/{owner}/{repo}/issues/{issue_number}/comments';
  for await (const comment of pages(request, route, { ...split(ref), issue_number: ref.issue }))
    if (typeof comment.body === 'string' && comment.body.includes(marker)) return true;
  return false;
}

/** The open PRs from the worker's own branch of this ticket. A PR that only names the ticket is someone else's. */
export async function workerPulls(request: GitHubRequest, ref: WorkRef): Promise<number[]> {
  const branch = `aiur/${ref.issue}`;
  const found: number[] = [];
  for await (const pull of pages(request, 'GET /repos/{owner}/{repo}/pulls', { ...split(ref), state: 'open' })) {
    const head = record(pull.head);
    const home = record(head.repo).full_name;
    if (typeof home !== 'string' || home.toLowerCase() !== ref.repo.toLowerCase()) continue;
    if (typeof pull.number !== 'number' || typeof head.ref !== 'string') continue;
    if (head.ref === branch || head.ref.startsWith(`${branch}-`)) found.push(pull.number);
  }
  return found;
}

/**
 * The PR that names a ticket and which opening of the ticket this is, from one read of its timeline. `isLate` when the
 * ticket was closed or reopened between its own read, which said `state`, and this one: its opening is not known then.
 */
export async function ticketTimeline(
  request: GitHubRequest,
  ref: WorkRef,
  state: 'open' | 'closed',
): Promise<Pick<WorkFacts, 'pr' | 'generation'> & { isLate: boolean }> {
  let found: WorkFacts['pr'];
  let events = 0;
  let reopened = 0;
  let last: 'open' | 'closed' = 'open';
  const route = 'GET /repos/{owner}/{repo}/issues/{issue_number}/timeline';
  for await (const event of pages(request, route, { ...split(ref), issue_number: ref.issue })) {
    events += 1;
    if (event.event === 'reopened') reopened += 1;
    if (event.event === 'reopened' || event.event === 'closed') last = event.event === 'closed' ? 'closed' : 'open';
    const source = record(record(event.source).issue);
    const pull = record(source.pull_request);
    const home = record(source.repository).full_name;
    if (event.event !== 'cross-referenced' || typeof source.number !== 'number' || !source.pull_request) continue;
    if (typeof home === 'string' && home.toLowerCase() !== ref.repo.toLowerCase()) continue;
    const merged = typeof pull.merged_at === 'string';
    if (!found?.merged || merged)
      found = { number: source.number, merged, ...(merged ? { mergedAt: pull.merged_at as string } : {}) };
  }
  /* A cut-off timeline may lack the newest reopening, and reading it again would not help. */
  const isWhole = events < MAX_PAGES * 100;
  const isLate = isWhole && last !== state;
  const isKnown = isWhole && !isLate;
  return { isLate, ...(found && { pr: found }), ...(isKnown && { generation: reopened + 1 }) };
}

/**
 * Record a started or closed ticket once per transition; a reopened ticket records again. A close is stored at GitHub's
 * `closedAt`, because nothing may read the ticket until long after it (#3763). A start is stored when it is seen, so it
 * also keeps `launchedAt`, the launcher's time for the run that followed the latest queueing.
 */
export async function track(
  events: WorkEventLog | undefined,
  ref: WorkRef,
  facts: WorkFacts,
  workerStartedAt?: (ref: WorkRef, since?: string) => Promise<string | undefined>,
  closedAt?: string,
): Promise<void> {
  const kind = facts.state === 'in_progress' ? 'ticket.started' : facts.state === 'closed' ? 'ticket.closed' : null;
  if (!events || !kind) return;
  const recorded = () => events.latest(ref, ['ticket.queued', 'ticket.started', 'ticket.closed']) === kind;
  if (recorded()) return;
  const launchedAt =
    kind === 'ticket.started' ? await workerStartedAt?.(ref, events.list(ref, 'ticket.queued').at(-1)?.at) : undefined;
  // Another read may have recorded the start while this one looked up its time.
  if (recorded()) return;
  events.record(
    ref,
    kind,
    {
      ...(facts.outcome ? { outcome: facts.outcome } : {}),
      ...(facts.pr ?? {}),
      ...(facts.landed ? { landed: facts.landed } : {}),
      ...(launchedAt ? { launchedAt } : {}),
    },
    kind === 'ticket.closed' && closedAt ? notBeforeCancel(events, ref, closedAt) : undefined,
  );
}

/* A cancel is noted just after its own close, and the timeline must not list the close ahead of the request. */
function notBeforeCancel(events: WorkEventLog, ref: WorkRef, closedAt: string): string {
  const asked = events.list(ref, 'ticket.cancel_requested').at(-1)?.at;
  return asked && Date.parse(asked) > Date.parse(closedAt) ? asked : closedAt;
}

/** GitHub's reopen count plus one: a ticket that was never reopened is generation 1. */
export async function generationOf(request: GitHubRequest, ref: WorkRef): Promise<number> {
  let reopened = 0;
  const route = 'GET /repos/{owner}/{repo}/issues/{issue_number}/timeline';
  for await (const event of pages(request, route, { ...split(ref), issue_number: ref.issue }))
    if (event.event === 'reopened') reopened += 1;
  return reopened + 1;
}

/**
 * Create an issue with exactly one POST. A refusal GitHub answered (4xx) is final; anything else (5xx, timeout, a
 * reset) may have created the issue, so it throws `OutcomeUnknownError` and the caller recovers by marker instead of
 * posting again: the retrying client once filed a second issue with the same marker after a lost acknowledgment.
 */
export async function createOnce(
  request: GitHubRequest,
  repo: string,
  issue: { title: string; body: string; labels: string[] },
  marker: { jobId: string; key: string },
): Promise<{ number: number; url: string }> {
  let data: Json;
  try {
    data = record((await request('POST /repos/{owner}/{repo}/issues', { ...split({ repo }), ...issue })).data);
  } catch (error) {
    const status = record(error).status;
    if (typeof status === 'number' && status >= 400 && status < 500) throw error;
    throw new OutcomeUnknownError(repo, marker.jobId, marker.key);
  }
  if (typeof data.number !== 'number') throw new OutcomeUnknownError(repo, marker.jobId, marker.key);
  return { number: data.number, url: typeof data.html_url === 'string' ? data.html_url : '' };
}
