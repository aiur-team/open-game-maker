import { createIssuesClient } from '@ogm/builder';
import { createReviewGitHubRequest, reviewRepoPath as repoPath } from './github.js';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const numbered = (ticket: string) => /^[1-9]\d{0,15}$/u.test(ticket);

// The labels OGM sets on a ticket's issue for aiur to read: a rung's `phase:` and effort, and a ticket's own model.
export function createIssueLabelWriter(token: string, fetchImpl: typeof fetch) {
  const labels = createIssuesClient({ token });
  const request = createReviewGitHubRequest(token, fetchImpl);
  // Removes the controlled labels that are not wanted, then adds the wanted ones the issue lacks.
  async function replace(repo: string, ticket: string, controlled: RegExp, desired: string[]) {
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
    async setFidelity(repo: string, ticket: string, phase: string, effort: string) {
      if (!numbered(ticket) || !['mock', 'prototype', 'build', 'polish'].includes(phase) || !EFFORTS.includes(effort))
        throw new Error('invalid_fidelity_labels');
      await replace(repo, ticket, /^(?:phase:.+|model:(?:low|medium|high|xhigh|max))$/u, [
        `phase:${phase}`,
        `model:${effort}`,
      ]);
    },
    // A ticket's own model, class and effort (#2158): every `model:` label is replaced by the given ones.
    async setModel(repo: string, ticket: string, desired: string[]) {
      if (!numbered(ticket) || desired.some((label) => !/^model:[A-Za-z0-9.-]+$/u.test(label)))
        throw new Error('invalid_model_labels');
      await replace(repo, ticket, /^model:/u, desired);
    },
  };
}
