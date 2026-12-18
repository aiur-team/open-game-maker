import { request as octokitRequest } from '@octokit/request';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';

import { OutcomeUnknownError, type GitHubRequest, type GitHubResponse, type IssuesClient } from '../github/issues.js';
import type { WorkEventLog } from './events.js';
import { workFacts, type IssueView } from './facts.js';
import { findFiled, hasComment, linkedPr, record, SOURCE_LABEL, split, track } from './github-reads.js';

/** `start` puts these on the issue; the fleet tick launches open issues carrying `source:app` + `agent:todo`. */
export const QUEUE_LABELS = ['agent:todo', 'agent:queued', 'source:app'] as const;
export { SOURCE_LABEL };
const KEY = /^[A-Za-z0-9_.:-]{1,128}$/;

export type GitHubWorkRunnerDeps = {
  issues: Pick<IssuesClient, 'create' | 'ensureLabel' | 'labels' | 'addLabels' | 'setStateLabel'>;
  request: GitHubRequest;
  events?: WorkEventLog;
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

/** An authenticated REST caller for the runner; octokit throws on any non-2xx status, 304 included. */
export function githubRequest(token: string): GitHubRequest {
  const authenticated = octokitRequest.defaults({ headers: { authorization: `token ${token}` } });
  return async (route, parameters) => (await authenticated(route, parameters)) as unknown as GitHubResponse;
}

/**
 * The MVP `WorkRunner`: GitHub labels are the queue, issue comments carry messages, and the issue plus its linked PR
 * is the progress read. Reads use conditional requests, so an unchanged issue costs no rate limit.
 */
export function createGitHubWorkRunner(deps: GitHubWorkRunnerDeps): WorkRunner {
  const cache = new Map<string, { etag: string; facts: WorkFacts }>();

  const runner: WorkRunner = {
    async file(input) {
      const marker = workMarker(input.key);
      const existing = await findFiled(deps.request, input.repo, marker);
      if (existing) return existing;
      const labels = [...new Set([...input.labels, SOURCE_LABEL])];
      for (const label of labels) await deps.issues.ensureLabel(input.repo, label);
      let ref: WorkRef;
      try {
        const body = `${input.body}\n\n${marker}`;
        const created = await deps.issues.create(input.repo, { title: input.title, body, labels });
        ref = { repo: input.repo, issue: created.number };
      } catch (error) {
        const found = error instanceof OutcomeUnknownError ? await findFiled(deps.request, input.repo, marker) : null;
        if (!found) throw error;
        ref = found;
      }
      deps.events?.record(ref, 'ticket.filed', { key: input.key });
      return ref;
    },

    async start(ref) {
      const labels = await deps.issues.labels(ref.repo, ref.issue);
      const states = labels.filter((label) => label.startsWith('agent:'));
      // Anything past todo/queued belongs to the launcher; a cancelled ticket is never re-queued.
      if (states.some((label) => label !== 'agent:todo' && label !== 'agent:queued')) return;
      const missing = QUEUE_LABELS.filter((label) => !labels.includes(label));
      if (!missing.length) return;
      for (const label of missing) await deps.issues.ensureLabel(ref.repo, label, '6f42c1', 'queued by the app');
      await deps.issues.addLabels(ref.repo, ref.issue, missing);
      deps.events?.record(ref, 'ticket.queued', { labels: missing });
    },

    async message(ref, text, key) {
      const marker = messageMarker(key);
      if (await hasComment(deps.request, ref, marker)) return;
      await deps.request('POST /repos/{owner}/{repo}/issues/{issue_number}/comments', {
        ...split(ref),
        issue_number: ref.issue,
        body: `${text}\n\n${marker}`,
      });
      deps.events?.record(ref, 'message.posted', { key });
    },

    async cancel(ref, reason) {
      const issue = record(
        (
          await deps.request('GET /repos/{owner}/{repo}/issues/{issue_number}', {
            ...split(ref),
            issue_number: ref.issue,
          })
        ).data,
      );
      if (issue.state === 'closed' && labelNames(issue.labels).includes('agent:cancelled')) return;
      await runner.message(ref, reason, 'cancel');
      await deps.issues.setStateLabel(ref.repo, ref.issue, 'cancelled', 'agent');
      await deps.request('PATCH /repos/{owner}/{repo}/issues/{issue_number}', {
        ...split(ref),
        issue_number: ref.issue,
        state: 'closed',
        state_reason: 'not_planned',
      });
      deps.events?.record(ref, 'ticket.cancel_requested', { reason });
    },

    async read(ref) {
      const id = `${ref.repo.toLowerCase()}#${ref.issue}`;
      const cached = cache.get(id);
      let response;
      try {
        response = await deps.request('GET /repos/{owner}/{repo}/issues/{issue_number}', {
          ...split(ref),
          issue_number: ref.issue,
          ...(cached ? { headers: { 'if-none-match': cached.etag } } : {}),
        });
      } catch (error) {
        if (cached && record(error).status === 304) return cached.facts;
        throw error;
      }
      if (cached && response.status === 304) return cached.facts;
      const view = issueView(response.data);
      const open = workFacts(view);
      // Only a started or closed ticket can have a PR; skip the timeline read while it waits in the queue.
      const facts = open.state === 'open' ? open : workFacts(view, await linkedPr(deps.request, ref));
      const etag = response.headers.etag;
      if (typeof etag === 'string') cache.set(id, { etag, facts });
      track(deps.events, ref, facts);
      return facts;
    },
  };
  return runner;
}
