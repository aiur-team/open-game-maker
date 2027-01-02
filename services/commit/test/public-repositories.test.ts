import { expect, it, vi } from 'vitest';

import { GitHubRateLimitError, GitHubRequestError } from '../src/github-request.js';
import { publicRepositories } from '../src/public-repositories.js';
import { createCommitApp } from '../src/server.js';
import { contextWith, fakeRequest, type Call } from './helpers.js';

const remote = (full_name: string, fields: object = {}) => ({
  ...{ full_name, private: false, visibility: 'public', description: 'A game', size: 10, stargazers_count: 7 },
  ...{ fork: false, archived: false, license: { spdx_id: 'MIT', name: 'MIT License' }, default_branch: 'main' },
  ...fields,
});

function service(answer: (call: Call) => unknown) {
  const { request, calls } = fakeRequest(answer);
  const clock = { now: 1_000_000 };
  const search = publicRepositories(
    async () => request,
    () => clock.now,
  );
  return { calls, clock, search };
}

it('searches by name and answers with short public results', async () => {
  const { search, calls } = service(() => ({
    items: [
      remote('a/lantern', { license: { spdx_id: 'NOASSERTION', name: 'Other' }, fork: true, size: 2_000_000 }),
      remote('studio/secret', { private: true, visibility: 'private' }),
      remote('studio/inside', { private: true, visibility: 'internal' }),
      remote('b/lantern', { license: null, description: null, archived: true }),
    ],
  }));
  const shown = { description: 'A game', stars: 7, fork: false, archived: false, license: null, defaultBranch: 'main' };
  expect(await search('studio', { text: 'lantern' })).toEqual([
    { ...shown, repository: 'a/lantern', license: 'Other', fork: true, tooLarge: true },
    { ...shown, repository: 'b/lantern', description: null, archived: true, tooLarge: false },
  ]);
  expect(calls).toEqual([
    { route: 'GET /search/repositories', parameters: { q: 'lantern in:name is:public fork:true', per_page: 10 } },
  ]);
});

it('takes typed text as words, never as search instructions', async () => {
  const { search, calls } = service(() => ({ items: [] }));
  await search('studio', { text: 'Castle is:private OR user:studio -light "x" ..y' });
  expect(calls[0]!.parameters.q).toBe('castle is private or user studio light x y in:name is:public fork:true');
});

it('hides a private repository behind the same answer as a missing one', async () => {
  const { search } = service(({ route, parameters }) => {
    if (route.endsWith('/commits/{ref}')) return { sha: 'a'.repeat(40) };
    if (parameters.repo === 'gone') throw new GitHubRequestError('missing', 404);
    return remote(`studio/${String(parameters.repo)}`, { private: parameters.repo === 'secret' });
  });
  expect(await search('studio', { repository: 'studio/secret' })).toEqual([]);
  expect(await search('studio', { repository: 'studio/gone' })).toEqual([]);
  const [open] = await search('studio', { repository: 'studio/open' });
  expect(open).toMatchObject({ repository: 'studio/open', tooLarge: false });
  expect(open).not.toHaveProperty('empty');
});

it('says when the repository of an exact name has no commit', async () => {
  const { search, calls } = service(({ route }) => {
    if (route.endsWith('/commits/{ref}')) throw new GitHubRequestError('github request failed', 409);
    return remote('a/lantern', { default_branch: 'trunk' });
  });
  expect(await search('studio', { repository: 'a/lantern' })).toMatchObject([{ empty: true }]);
  expect(calls.at(-1)?.parameters).toEqual({ owner: 'a', repo: 'lantern', ref: 'heads/trunk' });
});

it('counts exact names apart from words, so typing never blocks an import, nor the other way round', async () => {
  let refused = '';
  const { search, clock } = service(({ route }) => {
    if (refused !== '' && route.includes(refused)) throw new GitHubRateLimitError();
    return route.includes('/search/') ? { items: [] } : { ...remote('a/lantern'), sha: 'a'.repeat(40) };
  });
  const busy = { retryAfterSec: 60 };
  for (let at = 0; at < 25; at += 1) await search('studio', { text: `game ${at}` });
  await expect(search('studio', { text: 'one more' })).rejects.toMatchObject(busy);
  for (let at = 0; at < 40; at += 1) expect(await search('studio', { repository: `a/game-${at}` })).toHaveLength(1);
  await expect(search('studio', { repository: 'a/one-more' })).rejects.toMatchObject(busy);

  clock.now += 60_001;
  refused = '/search/';
  await expect(search('studio', { text: 'castle' })).rejects.toMatchObject(busy);
  expect(await search('studio', { repository: 'a/castle' })).toHaveLength(1);
  clock.now += 60_001;
  refused = '/repos/';
  await expect(search('studio', { repository: 'a/tower' })).rejects.toMatchObject(busy);
  expect(await search('studio', { text: 'tower' })).toEqual([]);
});

it('asks GitHub once for the same words, and again after a failure or some minutes', async () => {
  let broken = true;
  const { search, calls, clock } = service(() => {
    if (broken) throw new GitHubRequestError('github request failed', 502);
    return { items: [remote('a/lantern')] };
  });
  await expect(search('studio', { text: 'lantern' })).rejects.toThrow('github request failed');
  broken = false;
  await Promise.all([search('studio', { text: 'Lantern ' }), search('studio', { text: 'lantern' })]);
  await search('studio', { text: 'lantern' });
  expect(calls).toHaveLength(2);
  clock.now += 5 * 60_000 + 1;
  await search('studio', { text: 'lantern' });
  expect(calls).toHaveLength(3);
});

it('stays below the search limit of GitHub, and quiet for a minute once GitHub says stop', async () => {
  const { search, calls, clock } = service(() => ({ items: [] }));
  for (let at = 0; at < 25; at += 1) await search('studio', { text: `game ${at}` });
  clock.now += 20_000;
  await expect(search('studio', { text: 'one more' })).rejects.toMatchObject({ retryAfterSec: 40 });
  await search('studio', { text: 'game 3' });
  expect(calls).toHaveLength(25);
  clock.now += 40_001;
  await search('studio', { text: 'one more' });
  expect(calls).toHaveLength(26);

  const stopped = service(() => {
    throw new GitHubRateLimitError();
  });
  await expect(stopped.search('studio', { text: 'lantern' })).rejects.toMatchObject({ retryAfterSec: 60 });
  await expect(stopped.search('studio', { text: 'castle' })).rejects.toMatchObject({ retryAfterSec: 60 });
  expect(stopped.calls).toHaveLength(1);
});

it('answers only the API, and tells busy from unreachable', async () => {
  const answer = vi.fn<(call: Call) => unknown>(() => ({ items: [remote('a/lantern')] }));
  const { search } = service(answer);
  const { repos, ...operations } = contextWith(fakeRequest(() => ({})).request, { publicRepositories: search });
  const serviceToken = 't'.repeat(32);
  const audit = { append: async () => undefined };
  const app = createCommitApp({ serviceToken, operations, repos, audit, remoteAddress: () => '127.0.0.1' });
  const signedIn = { authorization: `Bearer ${serviceToken}` };
  const ask = async (body: unknown, headers: Record<string, string> = signedIn) => {
    const init = { method: 'POST', headers, body: JSON.stringify(body) };
    const response = await app.request('/internal/public-repositories', init);
    return [response.status, await response.json()] as const;
  };
  expect((await ask({ owner: 'studio', text: 'lantern' }, {}))[0]).toBe(401);
  expect((await ask({ owner: 'studio', repository: '../../user' }))[0]).toBe(400);
  expect(answer).not.toHaveBeenCalled();
  expect(await ask({ owner: 'studio', text: 'lantern' })).toMatchObject([
    200,
    { repositories: [{ repository: 'a/lantern' }] },
  ]);
  answer.mockImplementationOnce(() => {
    throw new GitHubRequestError('github request failed', 503);
  });
  expect(await ask({ owner: 'studio', text: 'castle' })).toEqual([503, { error: 'github_unavailable' }]);
  answer.mockImplementationOnce(() => {
    throw new GitHubRateLimitError();
  });
  expect(await ask({ owner: 'studio', text: 'tower' })).toEqual([429, { error: 'github_busy', retryAfterSec: 60 }]);
});
