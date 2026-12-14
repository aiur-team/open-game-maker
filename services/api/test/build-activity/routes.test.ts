import { schema } from '@ogm/db';
import { AiurHttpError } from '@ogm/aiur-client';
import { describe, expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { isAgentRoute } from '../../src/app/agent-routes.js';
import activityRoutes, { prefix } from '../../src/build-activity/routes.js';

const owner = 'u_60000000-0000-4000-8000-000000000001';
const player = 'u_60000000-0000-4000-8000-000000000002';
const editor = 'u_60000000-0000-4000-8000-000000000003';
const game = 'g_60000000-0000-4000-8000-000000000001';
const at = '2026-11-01T00:00:00.000Z';
const url = `/api/v1/games/${game}/build-activity`;

const row = (id: string, extra: object = {}) => ({
  identity: { repository: 'owner/repo', id, kind: 'ticket' },
  dependencies: [],
  unblocks: [],
  ...extra,
});
const snapshot = (...rows: object[]) => ({
  contract: 'aiur.build_activity',
  contract_version: 1,
  repository: 'owner/repo',
  sections: { now: rows, plan: [], nq: [], hist: [] },
});

async function setup(
  tickets = [
    { ticket: '10', labels: ['game:forest'] },
    { ticket: '11', labels: ['game:other'] },
  ],
) {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: owner,
      title: 'Game',
      slug: 'forest',
      githubOwner: 'Owner',
      githubRepo: 'repo',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: player, platformRole: 'none', capability: 'player', email: 'player@example.test' },
    { kind: 'user', userId: editor, platformRole: 'none', capability: 'creator', email: 'editor@example.test' },
  ]);
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets:
      state === 'open'
        ? tickets.map((t) => ({ ...t, title: 'T', closedAt: null, updatedAt: at, outcome: '', url: '' }))
        : [],
  });
  const buildActivity = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => snapshot(row('10')));
  deps.aiurClientForGame = async () => ({ buildActivity }) as never;
  const { app } = await makeApp(deps);
  return {
    app,
    deps,
    buildActivity,
    get: (path: string, user = owner) => app.request(url + path, { headers: asUser(user) }),
  };
}

describe('build activity routes', () => {
  it('sits inside the agent session boundary', () => {
    expect(activityRoutes.routes.length).toBeGreaterThan(0);
    for (const { path } of activityRoutes.routes)
      expect(isAgentRoute(`${prefix}${path.replace(':gameId', game)}`), path).toBe(true);
  });

  it('grants Aiur only this game’s tickets, and only for its creator', async () => {
    const { app, get, buildActivity } = await setup();
    expect((await get('/snapshot')).status).toBe(200);
    expect(buildActivity.mock.calls[0]!.slice(0, 3)).toEqual([
      owner,
      { repository: 'owner/repo', members: ['10'] },
      { resource: 'snapshot' },
    ]);
    expect((await app.request(`${url}/snapshot`)).status).toBe(401);
    expect((await get('/snapshot', player)).status).toBe(403);
    expect(buildActivity).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another game’s row', snapshot(row('10'), row('11'))],
    [
      'another repository’s row with the same number',
      snapshot({ ...row('10'), identity: { repository: 'x/y', id: '10', kind: 'ticket' } }),
    ],
    ['a dependency on another game’s ticket', snapshot(row('10', { dependencies: ['11'] }))],
  ])('withholds the whole document for %s', async (_name, document) => {
    const { get, buildActivity } = await setup();
    buildActivity.mockResolvedValueOnce(document);
    const response = await get('/snapshot');
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('"11"');
  });

  it('withholds a graph naming another game’s ticket', async () => {
    const { get, buildActivity } = await setup();
    buildActivity.mockResolvedValueOnce({
      contract: 'aiur.build_order',
      contract_version: 1,
      repository: 'owner/repo',
      tickets: [{ activity_identity: { repository: 'owner/repo', id: '11', kind: 'ticket' } }],
    });
    expect((await get('/build-order')).status).toBe(503);
  });

  it('passes a stale cursor on, so the package restarts from the snapshot', async () => {
    const { get, buildActivity } = await setup();
    buildActivity.mockRejectedValueOnce(new AiurHttpError(409, 'resync_required', 'stale', 'aiur'));
    const response = await get('/history?cursor=old');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'resync_required' });
  });

  it('shows a game with no tickets as empty without asking Aiur for an empty grant', async () => {
    const { get, buildActivity } = await setup([]);
    expect(await (await get('/snapshot')).json()).toMatchObject({ sections: { now: [], hist: [] } });
    expect(buildActivity).not.toHaveBeenCalled();
  });

  it('keeps the newest tickets that fit in the one header Aiur reads the grant from', async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ ticket: String(i + 1), labels: ['game:forest'] }));
    const { get, buildActivity } = await setup(many);
    await get('/snapshot');
    const { repository, members } = buildActivity.mock.calls[0]![1] as { repository: string; members: string[] };
    // Base64 of the grant adds a third; Aiur's server refuses a header past 10,000 bytes.
    expect(JSON.stringify(members.map((id) => `${repository}#${id}`)).length).toBeLessThanOrEqual(6_001);
    expect(members[0]).toBe('501');
    expect(members.length).toBeGreaterThan(300);
    expect(members).not.toContain('1');
  });
});

describe('build activity reads', () => {
  it('passes history and Build Order reads through with their query', async () => {
    const { get, buildActivity } = await setup();
    const page = { version: 'v', rows: [row('10')], history: { total: 1, next_cursor: null } };
    buildActivity.mockResolvedValueOnce(page);
    expect(await (await get('/history?cursor=next&limit=10')).json()).toEqual(page);
    const graph = {
      contract: 'aiur.build_order',
      contract_version: 1,
      repository: 'owner/repo',
      tickets: [{ activity_identity: row('10').identity }],
    };
    buildActivity.mockResolvedValueOnce(graph);
    expect(await (await get('/build-order?root=10')).json()).toEqual(graph);
    expect(buildActivity.mock.calls.map((call) => call[2])).toEqual([
      { resource: 'history', cursor: 'next', limit: '10' },
      { resource: 'build-order', root: '10' },
    ]);
  });

  it('refuses a creator with Edit access who does not own the game', async () => {
    const { get, buildActivity, deps } = await setup();
    const now = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: editor,
        email: 'editor@example.test',
        name: 'E',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: game, email: 'editor@example.test', access: 'edit', updatedBy: owner, updatedAt: at })
      .run();
    expect((await get('/snapshot', editor)).status).toBe(403);
    expect(buildActivity).not.toHaveBeenCalled();
  });

  it.each(['/snapshot?limit=101', '/history', '/history?cursor=x&limit=0', '/build-order?root=abc'])(
    'refuses %s without asking Aiur',
    async (path) => {
      const { get, buildActivity } = await setup();
      expect((await get(path)).status).toBe(422);
      expect(buildActivity).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new AiurHttpError(422, 'invalid_cursor', 'bad', 'aiur'), 422, 'invalid_cursor'],
    [new AiurHttpError(500, 'boom', 'secret detail', 'aiur'), 503, 'build_activity_unavailable'],
  ])('maps an Aiur failure (%#)', async (failure, status, code) => {
    const { get, buildActivity } = await setup();
    buildActivity.mockRejectedValueOnce(failure);
    const response = await get('/history?cursor=old');
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: code });
  });
});
