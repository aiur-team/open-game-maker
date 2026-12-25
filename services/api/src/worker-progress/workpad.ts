import { TrackerError } from './tracker.js';
import { withTimeout } from './work-view.js';

type Repository = { owner: string; name: string };
type CacheEntry = { body: string; expires: number; updatedAt?: string | null };

// A long ticket takes several requests, and its percent only adds to a row: a poll waits this long for it.
const LATE_MS = 3_000;

// Only the checklist-derived count leaves the API. Comment text never reaches the player. GitHub moves a ticket's
// `updatedAt` when a comment is written or edited, so with it a ticket is only read again once it has changed.
export function createWorkpadReader(defaultRepo: Repository, token: string, fetcher: typeof fetch = globalThis.fetch) {
  const cache = new Map<string, CacheEntry>();
  // A refused ticket is only asked for again when GitHub says so, or after half a minute.
  const refusals = new Map<string, { error: TrackerError; until: number }>();
  const running = new Map<string, Promise<string>>();
  const request = async (key: string, ticket: string, repo: Repository, updatedAt?: string | null) => {
    const path = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues/${ticket}/comments`;
    let found = '';
    for (let page = 1; ; page += 1) {
      const response = await fetcher(`${path}?per_page=100&page=${page}`, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `token ${token}`,
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const error = new TrackerError(response.status, response.headers);
        refusals.set(key, { error, until: error.retryAt ?? Date.now() + 30_000 });
        throw error;
      }
      const comments: unknown = await response.json();
      if (!Array.isArray(comments)) throw new Error('Invalid workpad response');
      for (const comment of comments) {
        if (typeof comment?.body === 'string' && /^## Agent Workpad\s*$/m.test(comment.body)) found = comment.body;
      }
      if (found || comments.length < 100) break;
    }
    if (cache.size >= 200 && !cache.has(key)) cache.delete(cache.keys().next().value!);
    cache.set(key, { body: found, expires: Date.now() + 30_000, updatedAt });
    return found;
  };
  return async (ticket: string, repo: Repository = defaultRepo, updatedAt?: string | null): Promise<string> => {
    if (!/^[1-9]\d*$/.test(ticket)) return '';
    const key = `${repo.owner}/${repo.name}#${ticket}`;
    const cached = cache.get(key);
    if (cached && (updatedAt ? cached.updatedAt === updatedAt : cached.expires > Date.now())) return cached.body;
    const refusal = refusals.get(key);
    if (refusal && refusal.until > Date.now()) throw refusal.error;
    refusals.delete(key);
    const read = running.get(key) ?? request(key, ticket, repo, updatedAt).finally(() => running.delete(key));
    running.set(key, read);
    if (!updatedAt) return read;
    // The last known checklist stands while a newer one is late, which counts as soon as it has arrived.
    return withTimeout(read, LATE_MS).catch((error: unknown) => {
      if (cached && error instanceof Error && error.name === 'TimeoutError') return cached.body;
      throw error;
    });
  };
}

// Preview records contain ticket IDs; look up their durable titles for creators who reopen the app later.
export function createTicketTitleReader(
  defaultRepo: Repository,
  token: string,
  fetcher: typeof fetch = globalThis.fetch,
) {
  const cache = new Map<string, CacheEntry>();
  return async (ticket: string, repo: Repository = defaultRepo): Promise<string> => {
    if (!/^[1-9]\d*$/.test(ticket)) return '';
    const key = `${repo.owner}/${repo.name}#${ticket}`;
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.body;
    const path = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues/${ticket}`;
    const response = await fetcher(path, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `token ${token}`,
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Ticket request failed (${response.status})`);
    const issue: unknown = await response.json();
    const title =
      typeof issue === 'object' && issue !== null && 'title' in issue && typeof issue.title === 'string'
        ? issue.title.trim().split(/\s+/).slice(0, 4).join(' ')
        : '';
    if (cache.size >= 200 && !cache.has(key)) cache.delete(cache.keys().next().value!);
    cache.set(key, { body: title, expires: Date.now() + 30_000 });
    return title;
  };
}
