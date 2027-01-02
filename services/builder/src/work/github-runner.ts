import { request as octokitRequest } from '@octokit/request';
import {
  EXTERNAL_WORKER_LABEL,
  type WorkEventKind,
  type WorkFacts,
  type WorkLogEntry,
  type WorkReceipt,
  type WorkRef,
  type WorkRunner,
} from '@ogm/contracts';

import { closeAsNotPlanned } from '../github/close-issue.js';
import { OutcomeUnknownError, type GitHubRequest, type GitHubResponse, type IssuesClient } from '../github/issues.js';
import type { WorkEvent } from './events.js';
import type { WorkEventLog } from './events.js';
import { workFacts, type IssueView } from './facts.js';
import {
  createOnce,
  findFiled,
  generationOf,
  hasComment,
  record,
  SOURCE_LABEL,
  split,
  ticketTimeline,
  track,
  workerPulls,
} from './github-reads.js';
import { createContains, landedBy } from './landed.js';
import { createOutsideClaims } from './outside-claim.js';

/** `start` puts these on the issue; the fleet tick launches open issues carrying `source:app` + `agent:todo`. */
export const QUEUE_LABELS = ['agent:todo', 'agent:queued', 'source:app'] as const;
export { SOURCE_LABEL };
/** How long a closed ticket goes without proof after GitHub did not say what closed it. */
const ASK_AGAIN_MS = 5 * 60_000;
/** A stopped worker is gone by then. */
const WORKER_END_MS = 2 * 60_000;
/** An answer of GitHub's; `until` is set when a part of it is missing and must be asked for again. */
type Kept = { etag: string; facts: WorkFacts; until?: number };
const unexpired = (kept?: Kept) => (kept && Date.now() >= (kept.until ?? Infinity) ? undefined : kept);
const KEY = /^[A-Za-z0-9_.:-]{1,128}$/;

export type GitHubWorkRunnerDeps = {
  issues: Pick<IssuesClient, 'ensureLabel' | 'addLabels' | 'removeLabel' | 'setStateLabel'>;
  request: GitHubRequest;
  events?: WorkEventLog;
  /** The worker's run history in plain words (`createRunLogHistory`); without it the runner has no history read. */
  history?: (ref: WorkRef) => Promise<WorkLogEntry[]>;
  /** Only a workflow engine can supply a definition and attempts; GitHub's queue labels don't describe them (#2159). */
  workflow?: WorkRunner['workflow'];
  /** Stops the ticket's running worker, if it has one; it must not throw: a cancelled ticket is closed by then. */
  stopWorker?: (ref: WorkRef) => Promise<boolean>;
  /** Tells the launcher a ticket was queued or got a message; it must not throw, because GitHub already has both. */
  wakeWorker?: () => Promise<void>;
  /** When the launcher first started this ticket's worker at or after `since`; GitHub's labels carry no such time. */
  workerStartedAt?: (ref: WorkRef, since?: string) => Promise<string | undefined>;
};

const labelNames = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((label) => {
        const name = typeof label === 'string' ? label : record(label).name;
        return typeof name === 'string' ? [name] : [];
      })
    : [];

function issueView(data: unknown): IssueView {
  const issue = record(data);
  return {
    state: issue.state === 'closed' ? 'closed' : 'open',
    stateReason: typeof issue.state_reason === 'string' ? issue.state_reason : null,
    ...(typeof issue.closed_at === 'string' ? { closedAt: issue.closed_at } : {}),
    ...(typeof issue.title === 'string' ? { title: issue.title } : {}),
    labels: labelNames(issue.labels),
    updatedAt: typeof issue.updated_at === 'string' ? issue.updated_at : new Date(0).toISOString(),
    openBlockers: Number(record(issue.issue_dependencies_summary).blocked_by) || 0,
  };
}

function checkKey(key: string): string {
  if (!KEY.test(key)) throw new TypeError(`Invalid work key: ${key}`);
  return key;
}

export const workMarker = (key: string) => `<!-- ogm-work:${checkKey(key)} -->`;
export const messageMarker = (key: string) => `<!-- ogm-msg:${checkKey(key)} -->`;

// The only words a message leaves on GitHub: the creator's text stays in OGM behind its opaque key.
const messagePointer = (ref: WorkRef, key: string) =>
  `A message from the app is waiting for this ticket (\`ogm-msg:${key}\`). ` +
  `Read it on the host with \`gm work messages ${ref.repo}#${ref.issue}\`.`;

const receiptOf = (ref: WorkRef, key: string, event: WorkEvent): WorkReceipt => ({
  ref,
  key,
  generation: Number(event.detail.generation) || 1,
  applied: true,
  at: event.at,
});

/** An authenticated REST caller for the runner; octokit throws on any non-2xx status, 304 included. */
export function githubRequest(token: string): GitHubRequest {
  const authenticated = octokitRequest.defaults({ headers: { authorization: `token ${token}` } });
  return async (route, parameters) => (await authenticated(route, parameters)) as unknown as GitHubResponse;
}

/** Posts a comment unless one already carries its marker. */
async function commentOnce(request: GitHubRequest, ref: WorkRef, body: string, marker: string): Promise<void> {
  if (await hasComment(request, ref, marker)) return;
  await request('POST /repos/{owner}/{repo}/issues/{issue_number}/comments', {
    ...split(ref),
    issue_number: ref.issue,
    body: `${body}\n\n${marker}`,
  });
}

/**
 * Closes what the stopped ticket's worker had open, so none of it can merge (#3682). Its branch stays. Says whether one
 * merged in the same moment.
 */
async function closePulls(
  request: GitHubRequest,
  ref: WorkRef,
  reason: string,
  marker: string,
  onClosed?: () => void,
): Promise<boolean> {
  let isMerged = false;
  for (const pull of await workerPulls(request, ref)) {
    const route = 'PATCH /repos/{owner}/{repo}/pulls/{pull_number}';
    const { data } = await request(route, { ...split(ref), pull_number: pull, state: 'closed' });
    if (record(data).merged_at) {
      isMerged = true;
      continue;
    }
    onClosed?.();
    const note = `${reason} This pull request is closed so that it can't merge. Its branch is kept.`;
    await commentOnce(request, { repo: ref.repo, issue: pull }, note, marker);
  }
  return isMerged;
}

/**
 * The worker takes a while to end and can still open one until then. The cancel itself is done by now and stands.
 * ponytail: a restart of the server in these minutes drops it; a durable outbox if that is ever seen to happen.
 */
function closeLatePulls(...[request, ref, reason, marker]: Parameters<typeof closePulls>): void {
  let tries = 3;
  const sweep = () =>
    void closePulls(request, ref, reason, marker).catch((error: unknown) => {
      tries -= 1;
      if (tries > 0) return void setTimeout(sweep, WORKER_END_MS).unref();
      console.error(JSON.stringify({ event: 'late_pulls_not_closed', issue: ref.issue, error: (error as Error).name }));
    });
  setTimeout(sweep, WORKER_END_MS).unref();
}

/** The name of a cancel's error once it has closed a PR: nobody is to repair that one, whether Stop is pressed again or not. */
export const HALF_STOPPED = 'HalfStopped';

/** Whether the ticket was open and is now cancelled, with what its worker had open. */
async function cancelTicket(
  deps: GitHubWorkRunnerDeps,
  ref: WorkRef,
  view: IssueView,
  reason: string,
  marker: string,
): Promise<boolean> {
  // A closed ticket is never re-closed: a merged one stays delivered, a cancelled one stays as it was.
  if (view.state === 'closed') return false;
  // Before the ticket closes: a cancel that fails here can be asked for again.
  let hasClosed = false;
  try {
    if (await closePulls(deps.request, ref, reason, marker, () => (hasClosed = true))) return false;
    await commentOnce(deps.request, ref, reason, marker);
    await deps.issues.setStateLabel(ref.repo, ref.issue, 'cancelled', 'agent');
    await closeAsNotPlanned(deps.request, ref.repo, ref.issue);
  } catch (error) {
    if (!hasClosed) throw error;
    throw Object.assign(new Error((error as Error).message, { cause: error }), { name: HALF_STOPPED });
  }
  // After the close, so the launcher cannot start the ticket again.
  await deps.stopWorker?.(ref);
  closeLatePulls(deps.request, ref, reason, marker);
  return true;
}

/** Files one issue per key: an existing or unacknowledged create is found by its marker, never posted twice. */
async function fileOnce(deps: GitHubWorkRunnerDeps, input: Parameters<WorkRunner['file']>[0]): Promise<WorkRef> {
  const marker = workMarker(input.key);
  const existing = await findFiled(deps.request, input.repo, marker);
  if (existing) return existing;
  const labels = [...new Set([...input.labels, SOURCE_LABEL])];
  for (const label of labels) await deps.issues.ensureLabel(input.repo, label);
  const issue = { title: input.title, body: `${input.body}\n\n${marker}`, labels };
  let ref: WorkRef;
  try {
    ref = {
      repo: input.repo,
      issue: (await createOnce(deps.request, input.repo, issue, { jobId: 'work', key: input.key })).number,
    };
  } catch (error) {
    // An unknown outcome is held, never retried blind: recover the issue by its marker, closed ones included.
    const found = error instanceof OutcomeUnknownError ? await findFiled(deps.request, input.repo, marker) : null;
    if (!found) throw error;
    ref = found;
  }
  deps.events?.record(ref, 'ticket.filed', { key: input.key });
  return ref;
}

/**
 * Only a started or closed ticket can have a PR, and GitHub names an open one that was reopened; any other that waits in
 * the queue costs no timeline read. `isLate`: ask again, for the timeline did not answer or does not fit the ticket.
 */
async function ticketFacts(
  request: GitHubRequest,
  ref: WorkRef,
  view: IssueView,
): Promise<{ facts: WorkFacts; isLate: boolean; isUnproven?: boolean }> {
  const open = workFacts(view);
  const isWaiting = open.state === 'open';
  if (isWaiting && view.stateReason !== 'reopened') return { facts: { ...open, generation: 1 }, isLate: false };
  const read = ticketTimeline(request, ref, view.state);
  const { pr, generation, isLate } = await (isWaiting
    ? read.catch(() => ({ isLate: true }) as Awaited<typeof read>)
    : read);
  const facts = { ...(isWaiting ? open : workFacts(view, pr)), ...(generation && { generation }) };
  if (facts.outcome !== 'delivered') return { facts, isLate };
  try {
    const landed = await landedBy(request, ref);
    return { facts: { ...facts, ...(landed && { landed }) }, isLate };
  } catch {
    return { facts, isLate, isUnproven: true };
  }
}

/** What the runner can say and do only with an event history, or with a worker on this host. */
function optionalParts(
  { events, issues, request, stopWorker }: GitHubWorkRunnerDeps,
  view: (ref: WorkRef) => Promise<IssueView>,
): Partial<WorkRunner> {
  const pause = stopWorker ? { pause: stopWorker } : {};
  if (!events) return pause;
  return {
    ...pause,
    timeline: async (ref) => events.timeline(ref),
    ...createOutsideClaims({ issues, request, events, view }),
  };
}

/**
 * The MVP `WorkRunner`: GitHub labels are the queue, issue comments carry opaque message pointers, and the issue plus
 * its linked PR is the progress read. Reads use conditional requests, so an unchanged issue costs no rate limit.
 */
export function createGitHubWorkRunner(deps: GitHubWorkRunnerDeps): WorkRunner {
  const cache = new Map<string, Kept>();
  const getIssue = async (ref: WorkRef, headers?: Record<string, string>) =>
    deps.request('GET /repos/{owner}/{repo}/issues/{issue_number}', {
      ...split(ref),
      issue_number: ref.issue,
      ...(headers ? { headers } : {}),
    });

  // A keyed write: a stored receipt answers a repeat without touching GitHub; otherwise act on the current generation.
  async function keyed(
    ref: WorkRef,
    kind: WorkEventKind,
    key: string,
    act: (view: IssueView) => Promise<boolean>,
    detail: Record<string, unknown> = {},
  ): Promise<WorkReceipt> {
    checkKey(key);
    const stored = deps.events?.find(ref, kind, key);
    if (stored) return receiptOf(ref, key, stored);
    const view = issueView((await getIssue(ref)).data);
    const generation = await generationOf(deps.request, ref);
    const applied = await act(view);
    const at = applied ? deps.events?.record(ref, kind, { key, generation, ...detail }) : undefined;
    // After the record: the launcher asks the API which messages are unread.
    if (applied && (kind === 'ticket.queued' || kind === 'message.posted')) await deps.wakeWorker?.();
    return { ref, key, generation, applied, at: at ?? new Date().toISOString() };
  }

  return {
    ...(deps.history ? { history: deps.history } : {}),
    ...(deps.workflow ? { workflow: deps.workflow } : {}),
    ...optionalParts(deps, async (ref) => issueView((await getIssue(ref)).data)),
    file: (input) => fileOnce(deps, input),
    contains: createContains(deps.request),

    start: (ref, key) =>
      keyed(ref, 'ticket.queued', key, async (view) => {
        const states = view.labels.filter((label) => label.startsWith('agent:'));
        if (view.labels.includes(EXTERNAL_WORKER_LABEL)) return false;
        // Anything past todo/queued belongs to the launcher; a closed or cancelled ticket is never re-queued.
        if (view.state === 'closed' || states.some((label) => label !== 'agent:todo' && label !== 'agent:queued'))
          return false;
        const missing = QUEUE_LABELS.filter((label) => !view.labels.includes(label));
        for (const label of missing) await deps.issues.ensureLabel(ref.repo, label, '6f42c1', 'queued by the app');
        if (missing.length) await deps.issues.addLabels(ref.repo, ref.issue, missing);
        return true;
      }),

    message: (ref, text, key) =>
      keyed(
        ref,
        'message.posted',
        key,
        async () => {
          await commentOnce(deps.request, ref, messagePointer(ref, key), messageMarker(key));
          return true;
        },
        { text },
      ),

    cancel: (ref, reason, key) =>
      keyed(
        ref,
        'ticket.cancel_requested',
        key,
        (view) => cancelTicket(deps, ref, view, reason, messageMarker(`cancel-${key}`)),
        { reason },
      ),

    async read(ref) {
      const id = `${ref.repo.toLowerCase()}#${ref.issue}`;
      const cached = unexpired(cache.get(id));
      let response;
      try {
        response = await getIssue(ref, cached ? { 'if-none-match': cached.etag } : undefined);
      } catch (error) {
        if (cached && record(error).status === 304) return cached.facts;
        throw error;
      }
      if (cached && response.status === 304) return cached.facts;
      const view = issueView(response.data);
      const { facts, isLate, isUnproven } = await ticketFacts(deps.request, ref, view);
      const etag = response.headers.etag;
      if (typeof etag === 'string' && !isLate)
        cache.set(id, { etag, facts, ...(isUnproven && { until: Date.now() + ASK_AGAIN_MS }) });
      await track(deps.events, ref, facts, deps.workerStartedAt, view.closedAt);
      return facts;
    },
  };
}
