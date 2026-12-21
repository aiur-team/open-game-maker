import { createIssuesClient } from '@ogm/builder';
import type { Registry } from '../app/registry.js';
import { createReviewGitHubRequest, createReviewProofReader, reviewRepoPath as repoPath } from './github.js';

export type ReviewIssues = {
  held(repo: string, ticket: string): Promise<boolean>;
  labels?(repo: string, ticket: string): Promise<string[]>;
  setFidelity(repo: string, ticket: string, phase: string, effort: string): Promise<void>;
  // A ticket's own model, class and effort (#2158): every `model:` label is replaced by the given ones.
  setModel(repo: string, ticket: string, labels: string[]): Promise<void>;
  legacyStarted(repo: string, ticket: string): Promise<boolean>;
  integrated(repo: string, sha: string, pr: number | null): Promise<boolean>;
  close(repo: string, ticket: string): Promise<void>;
  cancel(repo: string, ticket: string): Promise<void>;
};

export function createReviewIssues(token: string, fetchImpl: typeof fetch = globalThis.fetch): ReviewIssues {
  const labels = createIssuesClient({ token });
  const request = createReviewGitHubRequest(token, fetchImpl);
  async function readLabels(repo: string, ticket: string): Promise<string[]> {
    if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new Error('invalid_ticket');
    const value = await request('GET', `${repoPath(repo)}/issues/${ticket}`);
    if (
      !value ||
      typeof value !== 'object' ||
      !('labels' in value) ||
      !Array.isArray(value.labels) ||
      value.labels.some(
        (label: unknown) => !label || typeof label !== 'object' || !('name' in label) || typeof label.name !== 'string',
      )
    )
      throw new Error('github_review_invalid_response');
    return value.labels.map((label: { name: string }) => label.name);
  }
  // Removes the controlled labels that are not wanted, then adds the wanted ones the issue lacks.
  async function replaceLabels(repo: string, ticket: string, controlled: RegExp, desired: string[]) {
    const path = `${repoPath(repo)}/issues/${ticket}/labels`;
    const existing: string[] = [];
    for (let page = 1; ; page += 1) {
      const items = await request('GET', `${path}?per_page=100&page=${page}`);
      if (!Array.isArray(items) || items.some((item) => !item || typeof item.name !== 'string'))
        throw new Error('github_review_invalid_response');
      existing.push(...items.map((item) => item.name as string));
      if (items.length < 100) break;
    }
    for (const label of existing.filter((name) => controlled.test(name) && !desired.includes(name)))
      await request('DELETE', `${path}/${encodeURIComponent(label)}`);
    const missing = desired.filter((name) => !existing.includes(name));
    for (const label of missing) await labels.ensureLabel(repo, label);
    if (missing.length) await request('POST', path, { labels: missing });
  }
  return {
    labels: readLabels,
    async held(repo, ticket) {
      return (await readLabels(repo, ticket)).some((label) => label === 'agent:paused' || label.startsWith('hold:'));
    },
    async legacyStarted(repo, ticket) {
      if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new Error('invalid_ticket');
      const value = await request('GET', `${repoPath(repo)}/issues/${ticket}`);
      if (
        !value ||
        typeof value !== 'object' ||
        !('state' in value) ||
        !('labels' in value) ||
        !Array.isArray(value.labels)
      )
        throw new Error('github_review_invalid_response');
      if (value.state === 'closed') return true;
      if (
        value.state !== 'open' ||
        value.labels.some(
          (label: unknown) =>
            !label || typeof label !== 'object' || !('name' in label) || typeof label.name !== 'string',
        )
      )
        throw new Error('github_review_invalid_response');
      return value.labels.some((label: { name: string }) =>
        /:(?:todo|queued|in-progress|ci-wait|human-review|rework|merging|blocked|parked|error|done|cancelled|canceled|paused)$/u.test(
          label.name,
        ),
      );
    },
    async integrated(repo, sha, pr) {
      if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Error('invalid_review_sha');
      let commit = sha;
      if (pr !== null) {
        if (!Number.isSafeInteger(pr) || pr <= 0) throw new Error('invalid_review_pr');
        const value = await request('GET', `${repoPath(repo)}/pulls/${pr}`);
        if (
          !value ||
          typeof value !== 'object' ||
          !('head' in value) ||
          !value.head ||
          typeof value.head !== 'object' ||
          !('sha' in value.head) ||
          value.head.sha !== sha ||
          !('merged_at' in value)
        )
          throw new Error('review_pr_changed');
        if (typeof value.merged_at !== 'string') return false;
        if (!('merge_commit_sha' in value) || typeof value.merge_commit_sha !== 'string')
          throw new Error('review_merge_commit_missing');
        commit = value.merge_commit_sha;
      }
      const value = await request('GET', `${repoPath(repo)}/compare/${commit}...main`);
      if (
        !value ||
        typeof value !== 'object' ||
        !('status' in value) ||
        typeof value.status !== 'string' ||
        !['identical', 'ahead', 'behind', 'diverged'].includes(value.status)
      )
        throw new Error('github_review_invalid_response');
      return value.status === 'identical' || value.status === 'ahead';
    },
    async setFidelity(repo, ticket, phase, effort) {
      if (
        !/^[1-9]\d{0,15}$/u.test(ticket) ||
        !['mock', 'prototype', 'build', 'polish'].includes(phase) ||
        !['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)
      )
        throw new Error('invalid_fidelity_labels');
      await replaceLabels(repo, ticket, /^(?:phase:.+|model:(?:low|medium|high|xhigh|max))$/u, [
        `phase:${phase}`,
        `model:${effort}`,
      ]);
    },
    async setModel(repo, ticket, desired) {
      if (!/^[1-9]\d{0,15}$/u.test(ticket) || desired.some((label) => !/^model:[A-Za-z0-9.-]+$/u.test(label)))
        throw new Error('invalid_model_labels');
      await replaceLabels(repo, ticket, /^model:/u, desired);
    },
    async close(repo, ticket) {
      if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new Error('invalid_ticket');
      await request('PATCH', `${repoPath(repo)}/issues/${ticket}`, { state: 'closed', state_reason: 'completed' });
    },
    async cancel(repo, ticket) {
      if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new Error('invalid_ticket');
      await request('PATCH', `${repoPath(repo)}/issues/${ticket}`, { state: 'closed', state_reason: 'not_planned' });
    },
  };
}

export function registerReviewIssues(registry: Registry, token: string): ReviewIssues {
  const issues = createReviewIssues(token);
  registry.fidelityWriter = issues;
  registry.ticketModelWriter = issues.setModel;
  registry.reviewHold = issues.held;
  registry.reviewLabels = issues.labels!;
  registry.reviewProofRequired = createReviewProofReader(token);
  return issues;
}
