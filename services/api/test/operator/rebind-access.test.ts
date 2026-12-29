import { join } from 'node:path';

import { RepositoryRebindResultSchema } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { CommitServiceInstallationLookup } from '../../src/github/installations.js';
import { createReviewRepoReader, createWriteAccessReader } from '../../src/review-rounds/github.js';
import { fixture } from './rebind-game-fixture.js';

const REPO = '/repos/example/standalone';
const COMMIT = '/internal/repositories/example/standalone/installation';
type Answer = () => Response;
const allowed: Record<string, Answer> = {
  [`${REPO}/issues`]: () => Response.json([]),
  [REPO]: () => Response.json({ permissions: { pull: true, push: true } }),
  [COMMIT]: () => Response.json({ installed: true }),
};
const hidden: Answer = () => new Response('{}', { status: 404 });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The move, with a fake GitHub (and a commit service that asks it) giving `answers` over full access. */
async function moving(answers: Record<string, Answer> = {}) {
  const world = await fixture();
  vi.stubEnv('OGM_ASSET_CDN_ATTENTION', join(world.root, 'attention.md'));
  const seen: Record<string, string | null> = {};
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    seen[pathname] = new Headers(init?.headers).get('authorization');
    return { ...allowed, ...answers }[pathname]!();
  });
  const { registry } = world.deps;
  registry.reviewRepoReadable = createReviewRepoReader('intake-token');
  registry.botCanWrite = createWriteAccessReader('bot-token');
  registry.githubInstallations = new CommitServiceInstallationLookup({ baseUrl: 'http://127.0.0.1:4301', token: 'c' });
  const response = await world.send(world.plan);
  expect(response.status).toBe(200);
  const { access, daemonKey, daemon } = RepositoryRebindResultSchema.parse(await response.json());
  const apply = (extra: object = {}) =>
    world.send({ ...world.plan, expectedTarget: { daemonKey, daemon }, apply: true, ...extra });
  const repo = async () => (await world.facts()).game.repo;
  return { ...world, access, apply, repo, seen };
}

it('finds full access, asking as each identity, and moves the game', async () => {
  const { access, apply, seen } = await moving();
  expect(access).toEqual({ issues: 'ok', botWrite: 'ok', app: 'ok' });
  expect(seen).toEqual({ [`${REPO}/issues`]: 'token intake-token', [REPO]: 'token bot-token', [COMMIT]: 'Bearer c' });
  expect((await apply()).status).toBe(200);
});

it.each([
  ['the issues are hidden', 'issues', { [`${REPO}/issues`]: hidden }],
  ['the bot does not see the repository', 'botWrite', { [REPO]: hidden }],
  ['the bot may only read', 'botWrite', { [REPO]: () => Response.json({ permissions: { pull: true, push: false } }) }],
  ['the App is not installed', 'app', { [COMMIT]: () => Response.json({ installed: false }) }],
] as [string, string, Record<string, Answer>][])(
  'refuses to move while %s, unless told to',
  async (_why, what, answers) => {
    const { access, apply, repo, plan } = await moving(answers);
    const expected = { issues: 'ok', botWrite: 'ok', app: 'ok', [what]: 'missing' };
    expect(access).toEqual(expected);
    const refused = await apply();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'rebind_access_missing', details: { access: expected } });
    expect(await repo()).toEqual(plan.expected.repo);

    const moved = await apply({ allowMissingAccess: true });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ applied: true, access: expected });
    expect(await repo()).toEqual(plan.target.repo);
  },
);

it('calls access missing only when GitHub says so', async () => {
  const down = () => new Response('{}', { status: 502 });
  const { access, apply } = await moving({ [`${REPO}/issues`]: down, [REPO]: down, [COMMIT]: hidden });
  expect(access).toEqual({ issues: 'unknown', botWrite: 'unknown', app: 'unknown' });
  expect((await apply()).status).toBe(200);
});
