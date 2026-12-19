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

export async function linkedPr(
  request: GitHubRequest,
  ref: WorkRef,
): Promise<{ number: number; merged: boolean; mergedAt?: string } | undefined> {
  let found: { number: number; merged: boolean; mergedAt?: string } | undefined;
  const route = 'GET /repos/{owner}/{repo}/issues/{issue_number}/timeline';
  for await (const event of pages(request, route, { ...split(ref), issue_number: ref.issue })) {
    const source = record(record(event.source).issue);
    const pull = record(source.pull_request);
    const home = record(source.repository).full_name;
    if (event.event !== 'cross-referenced' || typeof source.number !== 'number' || !source.pull_request) continue;
    if (typeof home === 'string' && home.toLowerCase() !== ref.repo.toLowerCase()) continue;
    const merged = typeof pull.merged_at === 'string';
    if (!found?.merged || merged)
      found = { number: source.number, merged, ...(merged ? { mergedAt: pull.merged_at as string } : {}) };
  }
  return found;
}

/** Record a started or closed ticket once per transition; a reopened ticket records again. */
export function track(events: WorkEventLog | undefined, ref: WorkRef, facts: WorkFacts): void {
  const kind = facts.state === 'in_progress' ? 'ticket.started' : facts.state === 'closed' ? 'ticket.closed' : null;
  if (!events) return;
  const last = events.latest(ref, ['ticket.queued', 'ticket.started', 'ticket.closed']);
  if (kind && last !== kind)
    events.record(ref, kind, { ...(facts.outcome ? { outcome: facts.outcome } : {}), ...(facts.pr ?? {}) });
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
