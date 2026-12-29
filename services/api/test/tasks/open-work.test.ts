import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { OpenPull } from '../../src/worker-progress/open-pulls.js';
import { recordReport } from '../../src/worker-progress/reports.js';
import type { TrackerTicket } from '../../src/worker-progress/tracker.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const user = (n: number) => `u_40280000-0000-4000-8000-00000000000${n}`;
const [OWNER, EDITOR, PLAYER, ADMIN, VIEWER] = [1, 2, 3, 4, 5].map(user) as [string, string, string, string, string];
const BLOBS = 'g_40280000-0000-4000-8000-000000000001';
const DUSK = 'g_40280000-0000-4000-8000-000000000002';
const AT = '2026-12-29T00:00:00.000Z';

const ticket = (id: string, title: string, ...labels: string[]): TrackerTicket => ({
  ticket: id,
  title,
  labels,
  closedAt: null,
  updatedAt: AT,
  outcome: 'Closed',
  url: `https://github.com/fixture/shared/issues/${id}`,
});
const pull = (
  number: number,
  title: string,
  repo: string,
  closes: number[],
  rest: Partial<OpenPull> = {},
): OpenPull => ({
  repo,
  number,
  title,
  labels: [],
  refs: closes.map((issue) => ({ repo, issue })),
  draft: false,
  conflicting: false,
  checks: null,
  ...rest,
});

const SHARED = [
  ticket('1', 'Backlog idea', 'game:blobs'),
  ticket('2', 'Being built', 'game:blobs', 'agent:in-progress'),
  ticket('3', 'Has a pull request', 'game:blobs', 'agent:ci-wait'),
  ticket('4', 'Merged, still open', 'game:blobs'),
  ticket('5', 'Other game', 'game:dusk'),
  ticket('6', 'No game'),
];
const PULLS = [
  pull(20, 'feat(hud): bigger map', 'fixture/shared', [3], { checks: 'failed' }),
  pull(21, 'Draft by label', 'fixture/shared', [], { draft: true, labels: ['game:blobs'] }),
  pull(22, 'Dusk work', 'fixture/shared', [5], { checks: 'passed' }),
  pull(23, 'Unlinked', 'fixture/shared', []),
  pull(24, 'Clashes', 'fixture/shared', [1], { conflicting: true, checks: 'passed' }),
];

async function setup() {
  const deps = makeDeps();
  deps.config.coreRepo = { owner: 'fixture', name: 'app' };
  const principal = (userId: string, capability: 'creator' | 'player', platformRole: 'none' | 'admin' = 'none') =>
    ({ kind: 'user', userId, platformRole, capability, email: `${userId.at(-1)}@example.test` }) as Extract<
      Principal,
      { kind: 'user' }
    >;
  installUsers(deps, [
    principal(OWNER, 'creator'),
    principal(EDITOR, 'creator'),
    principal(PLAYER, 'player'),
    principal(VIEWER, 'creator'),
    principal(ADMIN, 'creator', 'admin'),
  ]);
  for (const [id, slug] of [
    [BLOBS, 'blobs'],
    [DUSK, 'dusk'],
  ] as const)
    deps.db
      .insert(schema.games)
      .values({
        id,
        slug,
        title: slug,
        ownerId: OWNER,
        githubOwner: 'fixture',
        githubRepo: 'shared',
        githubPath: `games/${slug}`,
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: AT,
      })
      .run();
  const now = new Date(AT);
  deps.db
    .insert(schema.user)
    .values(
      [EDITOR, PLAYER, VIEWER].map((id) => ({
        id,
        email: `${id.at(-1)}@example.test`,
        name: 'Fixture',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  const grant = (userId: string, access: 'edit' | 'play') =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: BLOBS, email: `${userId.at(-1)}@example.test`, access, updatedBy: OWNER, updatedAt: AT })
      .run();
  grant(EDITOR, 'edit');
  // An Edit setting left from before this account became a player counts for nothing.
  grant(PLAYER, 'edit');
  grant(VIEWER, 'play');
  deps.registry.trackerTickets = vi.fn(async ({ name }) => ({
    tickets: name === 'app' ? [ticket('90', 'App ticket', 'agent:todo')] : SHARED,
    stale: false,
  }));
  deps.registry.openPulls = vi.fn(async ({ name }) =>
    name === 'app'
      ? { pulls: [pull(91, 'App pull', 'fixture/app', [90], { checks: 'passed' })], merged: [], stale: false }
      : {
          pulls: PULLS,
          // Ticket 2 was opened again after its merge and is being built.
          merged: [2, 4].map((issue) => ({ repo: 'fixture/shared', issue })),
          stale: false,
        },
  );
  const { app } = await makeApp(deps);
  const work = async (userId: string) => {
    const response = await app.request('/api/v1/me/open-work', { headers: asUser(userId) });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      stale: boolean;
      work: { gameId: string; number: string; ticket: string | null; title: string; state: string; percent: number }[];
    };
    return {
      ...body,
      rows: Object.fromEntries(body.work.map((row) => [row.number, [row.gameId, row.state, row.percent]])),
    };
  };
  return { deps, app, work };
}

it('lists every open ticket and pull request of a game to someone with Edit access, by its stage', async () => {
  const { deps, work } = await setup();
  recordReport(deps.db, { repo: 'fixture/shared', issue: 2 }, { percent: 35, reason: 'Built', agent: 'worker' });
  const { rows, work: listed, stale } = await work(EDITOR);
  expect(stale).toBe(false);
  expect(rows).toEqual({
    '1': [BLOBS, 'conflicting', 50],
    '2': [BLOBS, 'in-progress', 35],
    '3': [BLOBS, 'red', 50],
    '4': [BLOBS, 'merged', 90],
    '20': [BLOBS, 'red', 50],
    '21': [BLOBS, 'draft', 20],
    '24': [BLOBS, 'conflicting', 50],
  });
  expect(listed).toHaveLength(7);
  // A pull request opens its ticket's window and says what it does, without the commit prefix.
  expect(listed.find(({ number }) => number === '20')).toMatchObject({
    kind: 'pull',
    ticket: '3',
    title: 'Bigger map',
  });
  expect(listed.find(({ number }) => number === '21')).toMatchObject({ ticket: null });
});

it('refuses a player, shows a maker who may only play none of it, and reads nothing for them', async () => {
  const { deps, app, work } = await setup();
  const status = async (headers: Record<string, string>) =>
    (await app.request('/api/v1/me/open-work', { headers })).status;
  expect([await status(asUser(PLAYER)), await status({})]).toEqual([403, 401]);
  expect((await work(VIEWER)).work).toEqual([]);
  expect(deps.registry.trackerTickets).not.toHaveBeenCalled();
  expect(deps.registry.openPulls).not.toHaveBeenCalled();
});

it("adds the app's own work for an administrator only", async () => {
  const { work } = await setup();
  const { rows } = await work(ADMIN);
  expect(rows).toMatchObject({
    '5': [DUSK, 'green', 80],
    '22': [DUSK, 'green', 80],
    '90': ['core', 'green', 80],
    '91': ['core', 'green', 80],
  });
  expect(Object.values((await work(OWNER)).rows).map(([game]) => game)).not.toContain('core');
});

it('keeps the tickets and says the list is incomplete when the pull requests cannot be read', async () => {
  const { deps, work } = await setup();
  deps.registry.openPulls = async () => {
    throw new Error('GitHub is away');
  };
  const { rows, stale } = await work(EDITOR);
  expect(stale).toBe(true);
  expect(rows).toMatchObject({ '1': [BLOBS, 'open', 0], '3': [BLOBS, 'ci-wait', 0] });
});

it("lists every pull request of a game's own repository beside its tickets in the shared one", async () => {
  const { deps, work } = await setup();
  deps.config.aiurEnabled = false;
  deps.registry.workRunner = {} as never;
  deps.config.instanceRepo = { owner: 'fixture', name: 'shared' };
  deps.db.update(schema.games).set({ githubOwner: 'solo', githubRepo: 'blobs', githubPath: '' }).run();
  deps.registry.openPulls = async ({ owner }) => ({
    pulls:
      owner === 'solo' ? [pull(1, 'Solo pull', 'fixture/shared', [2], { repo: 'solo/blobs', checks: 'running' })] : [],
    merged: [],
    stale: false,
  });
  const { work: listed } = await work(EDITOR);
  expect(listed.filter(({ number }) => number === '1').map(({ state }) => state)).toEqual(['testing', 'open']);
  expect(listed.find(({ number }) => number === '2')).toMatchObject({ state: 'testing', percent: 40 });
});
