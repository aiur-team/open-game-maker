import type { ImportableRepository } from '@ogm/contracts';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { MAX_COPY_KB } from './copy-history.js';
import { GitHubRateLimitError, GitHubRequestError } from './github-request.js';
import type { RefuseCaller } from './internal-routes.js';
import type { GitHubRequest } from './types.js';

const CACHE_MS = 5 * 60_000;
const CACHE_SIZE = 500;
/** GitHub allows 30 searches a minute for one installation, and 5,000 other requests an hour, two for an exact name. */
const SEARCHES_A_MINUTE = 25;
const NAMES_A_MINUTE = 40;
const MINUTE_MS = 60_000;
const RESULTS = 10;

type RemotePublic = {
  full_name: string;
  private: boolean;
  visibility?: string;
  description: string | null;
  stargazers_count: number;
  fork: boolean;
  archived: boolean;
  size: number;
  license: { spdx_id: string | null; name: string } | null;
  default_branch: string;
};

/** The App also sees private repositories of its accounts. They end here, whoever asks. */
function importable(remote: RemotePublic): ImportableRepository[] {
  if (remote.private !== false || (remote.visibility ?? 'public') !== 'public') return [];
  const { license } = remote;
  return [
    {
      repository: remote.full_name,
      description: remote.description?.slice(0, 300) || null,
      stars: remote.stargazers_count,
      fork: remote.fork,
      archived: remote.archived,
      license: license && (license.spdx_id && license.spdx_id !== 'NOASSERTION' ? license.spdx_id : license.name),
      defaultBranch: remote.default_branch,
      tooLarge: remote.size > MAX_COPY_KB,
    },
  ];
}

const isStatus = (error: unknown, ...statuses: number[]) =>
  error instanceof GitHubRequestError && statuses.includes(error.status ?? 0);

/** A public repository by its `owner/name`; a private one reads as missing. */
export async function readPublicRepository(
  request: GitHubRequest,
  repository: string,
): Promise<ImportableRepository | undefined> {
  const [owner, repo] = repository.split('/');
  try {
    return importable((await request<RemotePublic>('GET /repos/{owner}/{repo}', { owner, repo })).data)[0];
  } catch (error) {
    // 451: taken down on legal request.
    if (isStatus(error, 404, 451)) return undefined;
    throw error;
  }
}

/** The newest commit of a public repository, or nothing when it has none. */
export async function readHead(
  request: GitHubRequest,
  { repository, defaultBranch }: ImportableRepository,
): Promise<string | undefined> {
  const [owner, repo] = repository.split('/');
  try {
    const route = 'GET /repos/{owner}/{repo}/commits/{ref}';
    return (await request<{ sha: string }>(route, { owner, repo, ref: `heads/${defaultBranch}` })).data.sha;
  } catch (error) {
    if (isStatus(error, 404, 409, 422)) return undefined;
    throw error;
  }
}

/** Only words: GitHub would read `is:private`, `-word`, `OR` or quotes as instructions. */
const searchWords = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, ' ')
    .replace(/(?<=^|\s)[-.]+/gu, '')
    .trim();

async function searchPublic(request: GitHubRequest, text: string): Promise<ImportableRepository[]> {
  const words = searchWords(text);
  if (words === '') return [];
  try {
    const q = `${words} in:name is:public fork:true`;
    const { data } = await request<{ items: RemotePublic[] }>('GET /search/repositories', { q, per_page: RESULTS });
    return data.items.flatMap(importable).slice(0, RESULTS);
  } catch (error) {
    // GitHub cannot search for this text.
    if (isStatus(error, 422)) return [];
    throw error;
  }
}

/** Waiting helps: this service or GitHub has answered enough for now. */
export class SearchBusyError extends Error {
  constructor(readonly retryAfterSec: number) {
    super('too many GitHub searches');
  }
}

type Query = { repository: string } | { text: string };
export type PublicRepositories = (owner: string, query: Query) => Promise<ImportableRepository[]>;

/** How much may be asked in a minute, and nothing for a minute once GitHub says stop. */
function newBudget(perMinute: number, now: () => number) {
  let asked: number[] = [];
  let quietUntil = 0;
  return {
    spend(): void {
      const at = now();
      asked = asked.filter((time) => time > at - MINUTE_MS);
      const until = Math.max(quietUntil, asked.length >= perMinute ? asked[0]! + MINUTE_MS : 0);
      if (until > at) throw new SearchBusyError(Math.ceil((until - at) / 1_000));
      asked.push(at);
    },
    stop(): SearchBusyError {
      quietUntil = now() + MINUTE_MS;
      return new SearchBusyError(MINUTE_MS / 1_000);
    },
  };
}

/** Asks GitHub about public repositories for people who type: equal questions are answered once, and few a minute. */
export function publicRepositories(
  requestFor: (owner: string) => Promise<GitHubRequest>,
  now: () => number = Date.now,
): PublicRepositories {
  const answers = new Map<string, { until: number; answer: Promise<ImportableRepository[]> }>();
  /* GitHub counts them apart too. An import asks for an exact name, so what people type must not use that up. */
  const words = newBudget(SEARCHES_A_MINUTE, now);
  const names = newBudget(NAMES_A_MINUTE, now);
  const budgetOf = (query: Query) => ('text' in query ? words : names);

  async function ask(owner: string, query: Query): Promise<ImportableRepository[]> {
    const request = await requestFor(owner);
    try {
      if ('text' in query) return await searchPublic(request, query.text);
      const found = await readPublicRepository(request, query.repository);
      if (!found) return [];
      return [(await readHead(request, found)) === undefined ? { ...found, empty: true as const } : found];
    } catch (error) {
      if (!(error instanceof GitHubRateLimitError)) throw error;
      throw budgetOf(query).stop();
    }
  }

  return async (owner, query) => {
    const key = JSON.stringify([owner, 'text' in query ? searchWords(query.text) : query]);
    const known = answers.get(key);
    if (known && known.until > now()) return known.answer;
    budgetOf(query).spend();
    const answer = ask(owner, query);
    answers.delete(key);
    answers.set(key, { until: now() + CACHE_MS, answer });
    if (answers.size > CACHE_SIZE) answers.delete(answers.keys().next().value!);
    answer.catch(() => {
      if (answers.get(key)?.answer === answer) answers.delete(key);
    });
    return answer;
  };
}

function parseQuery(value: unknown): { owner: string; query: Query } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { owner, repository, text } = value as Record<string, unknown>;
  if (typeof owner !== 'string' || !/^[a-z\d-]{1,39}$/iu.test(owner)) return undefined;
  if (typeof repository === 'string')
    return /^[a-z\d-]{1,39}\/[a-z\d._-]{1,100}$/iu.test(repository) ? { owner, query: { repository } } : undefined;
  return typeof text === 'string' && text.length <= 200 ? { owner, query: { text } } : undefined;
}

export function registerPublicRepositoryRoutes(
  app: Hono,
  refuseCaller: RefuseCaller,
  repositories: PublicRepositories | undefined,
): void {
  app.post('/internal/public-repositories', bodyLimit({ maxSize: 2048 }), async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const input = parseQuery(await context.req.json().catch(() => null));
    if (!input) return context.json({ error: 'invalid_repository_query' }, 400);
    try {
      if (!repositories) throw new Error('not configured');
      return context.json({ repositories: await repositories(input.owner, input.query) });
    } catch (error) {
      if (error instanceof SearchBusyError)
        return context.json({ error: 'github_busy', retryAfterSec: error.retryAfterSec }, 429);
      return context.json({ error: 'github_unavailable' }, 503);
    }
  });
}
