import { gameSourcePath, normalizeImportUrl } from '@ogm/contracts';

import { GitHubRequestError } from './github-request.js';
import type { OperationContext } from './ops/context.js';
import { normalizeGamePath } from './paths.js';
import type { GameRepository, GitHubRequest } from './types.js';

export type ExternalUpdateInput = {
  gameId: string;
  upstream: string;
  sourceId: number;
  targetId: number;
  importedRevision: string;
};

type Update =
  { status: 'unknown' | 'upToDate' } | { status: 'available'; currentRevision: string; upstreamRevision: string };
type Context = {
  app: OperationContext['app'];
  repos: { resolve(gameId: string, signal?: AbortSignal): Promise<GameRepository> };
};
type PublicReader = ((url: string, signal: AbortSignal, gameId: string) => Promise<unknown>) & {
  ensureAvailable(gameId: string): void;
};
type UpdateCache = Map<string, { until: number; result: Update }>;
const unknown: Update = { status: 'unknown' };
const sha = /^[a-f0-9]{40}$/u;
const maxRecipeBytes = 128 * 1024;
const maxResponseBytes = 512 * 1024;

function missing(error: unknown): boolean {
  return error instanceof GitHubRequestError && error.status === 404;
}

/** Bound GitHub responses before Octokit or JSON parsing can buffer them. */
export async function boundedGitHubFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.origin !== 'https://api.github.com') throw new Error('invalid GitHub endpoint');
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch(input, {
    ...init,
    redirect: 'error',
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
  if (!response.body || [204, 205, 304].includes(response.status)) return response;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxResponseBytes) {
      await reader.cancel();
      throw new Error('GitHub response too large');
    }
    chunks.push(value);
  }
  return new Response(Uint8Array.from(Buffer.concat(chunks)), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function createPublicReader(): PublicReader {
  let requests: { at: number; gameId: string }[] = [];
  let cooldownUntil = 0;
  const ensureAvailable = (gameId: string) => {
    const now = Date.now();
    requests = requests.filter(({ at }) => at > now - 3_600_000);
    if (
      requests.length >= 48 ||
      requests.filter((entry) => entry.gameId === gameId).length >= 16 ||
      now < cooldownUntil
    )
      throw new Error('upstream check temporarily rate limited');
  };
  const read = async (url: string, signal: AbortSignal, gameId: string) => {
    ensureAvailable(gameId);
    const now = Date.now();
    requests.push({ at: now, gameId });
    const response = await boundedGitHubFetch(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'open-game-maker' },
      signal,
    });
    if (response.status === 404) return undefined;
    if (response.status === 403 || response.status === 429) cooldownUntil = now + 300_000;
    if (!response.ok) throw new Error('upstream check unavailable');
    return response.json() as Promise<unknown>;
  };
  return Object.assign(read, { ensureAvailable });
}

function boundedRequest(request: GitHubRequest, signal: AbortSignal): GitHubRequest {
  return <T>(route: string, parameters: Record<string, unknown> = {}) =>
    request<T>(route, { ...parameters, request: { fetch: boundedGitHubFetch, signal } });
}

function upstreamParts(repository: string, revision: string): [string, string] | undefined {
  try {
    const url = normalizeImportUrl(`https://github.com/${repository}/tree/${revision}`);
    const parts = new URL(url).pathname.split('/').slice(1, 3);
    if (parts.join('/').toLowerCase() !== repository.toLowerCase()) return undefined;
    return [parts[0]!, parts[1]!];
  } catch {
    return undefined;
  }
}

async function recipeBlob(request: GitHubRequest, repository: GameRepository, treeSha: string): Promise<unknown> {
  const path = gameSourcePath(normalizeGamePath(repository.path), 'ogm.import-recipe.json');
  const segments = path.split('/');
  let current = treeSha;
  for (const [index, segment] of segments.entries()) {
    const { data } = await request<{
      truncated?: unknown;
      tree?: { path?: unknown; type?: unknown; mode?: unknown; sha?: unknown; size?: unknown }[];
    }>('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
      owner: repository.owner,
      repo: repository.name,
      tree_sha: current,
    });
    if (data.truncated !== false || !Array.isArray(data.tree)) return undefined;
    const matches = data.tree.filter((entry) => entry.path === segment);
    if (matches.length !== 1) return undefined;
    const entry = matches[0]!;
    if (typeof entry.sha !== 'string' || !sha.test(entry.sha)) return undefined;
    if (index < segments.length - 1) {
      if (entry.type !== 'tree' || entry.mode !== '040000') return undefined;
      current = entry.sha;
      continue;
    }
    if (
      entry.type !== 'blob' ||
      !['100644', '100755'].includes(String(entry.mode)) ||
      typeof entry.size !== 'number' ||
      entry.size < 0 ||
      entry.size > maxRecipeBytes
    )
      return undefined;
    const result = await request<{ encoding?: unknown; content?: unknown; size?: unknown }>(
      'GET /repos/{owner}/{repo}/git/blobs/{file_sha}',
      { owner: repository.owner, repo: repository.name, file_sha: entry.sha },
    );
    const { encoding, content, size } = result.data;
    if (encoding !== 'base64' || typeof content !== 'string' || typeof size !== 'number' || size > maxRecipeBytes)
      return undefined;
    const encoded = content.replaceAll('\n', '');
    if (
      encoded.length > Math.ceil(maxRecipeBytes / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(encoded)
    )
      return undefined;
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length !== size) return undefined;
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function remoteHead(request: GitHubRequest, repository: GameRepository): Promise<string | undefined> {
  const params = { owner: repository.owner, repo: repository.name };
  const ref = await request<{ object?: { sha?: unknown; type?: unknown } }>('GET /repos/{owner}/{repo}/git/ref/{ref}', {
    ...params,
    ref: 'heads/main',
  });
  const head = ref.data.object;
  if (!head || head.type !== 'commit' || typeof head.sha !== 'string' || !sha.test(head.sha)) return undefined;
  return head.sha;
}

async function remotePin(request: GitHubRequest, repository: GameRepository, input: ExternalUpdateInput, head: string) {
  const params = { owner: repository.owner, repo: repository.name };
  const commit = await request<{ tree?: { sha?: unknown } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    ...params,
    commit_sha: head,
  });
  const treeSha = commit.data.tree?.sha;
  if (typeof treeSha !== 'string' || !sha.test(treeSha)) return undefined;
  const recipe = await recipeBlob(request, repository, treeSha);
  if (!recipe || typeof recipe !== 'object' || !('upstream' in recipe)) return undefined;
  const source = recipe.upstream;
  if (!source || typeof source !== 'object' || !('repository' in source) || !('revision' in source)) return undefined;
  if (typeof source.repository !== 'string' || source.repository.toLowerCase() !== input.upstream.toLowerCase())
    return undefined;
  return typeof source.revision === 'string' && sha.test(source.revision) ? source.revision : undefined;
}

async function ahead(
  read: PublicReader,
  signal: AbortSignal,
  gameId: string,
  baseUrl: string,
  base: string,
  head: string,
) {
  const data = await read(`${baseUrl}/compare/${base}...${head}?per_page=1`, signal, gameId);
  return (
    !!data &&
    typeof data === 'object' &&
    'status' in data &&
    data.status === 'ahead' &&
    'ahead_by' in data &&
    typeof data.ahead_by === 'number' &&
    data.ahead_by > 0 &&
    'behind_by' in data &&
    data.behind_by === 0
  );
}

async function check(
  context: Context,
  input: ExternalUpdateInput,
  signal: AbortSignal,
  read: PublicReader,
  cache: UpdateCache,
  admit: (input: ExternalUpdateInput) => void,
): Promise<Update> {
  const parts = upstreamParts(input.upstream, input.importedRevision);
  if (!parts || !sha.test(input.importedRevision)) return unknown;
  const [owner, repo] = parts;
  try {
    read.ensureAvailable(input.gameId);
    const repository = await context.repos.resolve(input.gameId, signal);
    signal.throwIfAborted();
    const request = boundedRequest((await context.app.forOwner(repository.owner, signal)).request, signal);
    signal.throwIfAborted();
    const target = await request<{ id?: unknown }>('GET /repos/{owner}/{repo}', {
      owner: repository.owner,
      repo: repository.name,
    });
    if (target.data.id !== input.targetId) return unknown;
    const head = await remoteHead(request, repository);
    if (!head) return unknown;
    const cacheKey = JSON.stringify([
      input,
      repository.owner.toLowerCase(),
      repository.name.toLowerCase(),
      repository.path,
      head,
    ]);
    const existing = cache.get(cacheKey);
    const cached = existing && existing.until > Date.now() ? existing.result : undefined;
    let currentRevision: string | undefined;
    if (!cached) {
      admit(input);
      currentRevision = await remotePin(request, repository, input, head);
      if (!currentRevision) return unknown;
    }
    const baseUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const source = await read(baseUrl, signal, input.gameId);
    if (
      !source ||
      typeof source !== 'object' ||
      !('id' in source) ||
      source.id !== input.sourceId ||
      !('private' in source) ||
      source.private !== false
    ) {
      cache.delete(cacheKey);
      return unknown;
    }
    if (cached) return cached;
    if (!currentRevision) return unknown;
    if (
      currentRevision !== input.importedRevision &&
      !(await ahead(read, signal, input.gameId, baseUrl, input.importedRevision, currentRevision))
    )
      return unknown;
    const commits = await read(`${baseUrl}/commits?per_page=1`, signal, input.gameId);
    const upstreamHead = Array.isArray(commits) ? commits[0]?.sha : undefined;
    if (typeof upstreamHead !== 'string' || !sha.test(upstreamHead)) throw new Error('invalid upstream revision');
    let result: Update;
    if (upstreamHead === currentRevision) result = { status: 'upToDate' };
    else if (await ahead(read, signal, input.gameId, baseUrl, currentRevision, upstreamHead))
      result = { status: 'available', currentRevision, upstreamRevision: upstreamHead };
    else return unknown;
    signal.throwIfAborted();
    if (cache.size >= 100) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, { until: Date.now() + 900_000, result });
    return result;
  } catch (error) {
    if (missing(error)) return unknown;
    throw error;
  }
}

/** Recheck identities before reusing results and share a bounded anonymous GitHub budget. */
export function createExternalUpdateChecker(context: Context, timeoutMs = 25_000) {
  const inFlight = new Map<string, Promise<Update>>();
  const cache: UpdateCache = new Map();
  const read = createPublicReader();
  let checks: { at: number; sourceId: number; gameId: string }[] = [];
  let probes: { at: number; sourceId: number; gameId: string }[] = [];
  const admit = (input: ExternalUpdateInput) => {
    const now = Date.now();
    checks = checks.filter(({ at }) => at > now - 300_000);
    if (checks.filter((entry) => entry.gameId === input.gameId && entry.sourceId === input.sourceId).length >= 3)
      throw new Error('upstream check temporarily rate limited');
    checks.push({ at: now, sourceId: input.sourceId, gameId: input.gameId });
  };
  return (input: ExternalUpdateInput): Promise<Update> => {
    const key = JSON.stringify(input);
    const existing = inFlight.get(key);
    if (existing) return existing;
    if (inFlight.size >= 4) return Promise.reject(new Error('upstream check busy'));
    const now = Date.now();
    probes = probes.filter(({ at }) => at > now - 3_600_000);
    if (probes.length >= 120) return Promise.reject(new Error('upstream check temporarily rate limited'));
    if (probes.filter((entry) => entry.gameId === input.gameId && entry.sourceId === input.sourceId).length >= 12)
      return Promise.reject(new Error('upstream check temporarily rate limited'));
    probes.push({ at: now, sourceId: input.sourceId, gameId: input.gameId });
    const signal = AbortSignal.timeout(timeoutMs);
    const work = check(context, input, signal, read, cache, admit);
    const deadline = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('upstream check timed out')), { once: true }),
    );
    const result = Promise.race([work, deadline]);
    inFlight.set(key, result);
    void work.then(
      () => inFlight.delete(key),
      () => inFlight.delete(key),
    );
    return result;
  };
}
