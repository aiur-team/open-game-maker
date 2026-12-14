import { schema } from '@ogm/db';
import { AiurHttpError } from '@ogm/aiur-client';
import { describe, expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { isAgentRoute } from '../../src/app/agent-routes.js';
import activityRoutes, { prefix } from '../../src/build-activity/routes.js';

const owner = 'u_60000000-0000-4000-8000-000000000001';
const player = 'u_60000000-0000-4000-8000-000000000002';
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
  ]);
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets:
      state === 'open'
        ? tickets.map((t) => ({ ...t, title: 'T', closedAt: null, updatedAt: at, outcome: '', url: '' }))
        : [],
  });
  const buildActivity = vi.fn(async (..._args: unknown[]): Promise<unknown> => snapshot(row('10')));
  deps.aiurClientForGame = async () => ({ buildActivity }) as never;
  const { app } = await makeApp(deps);
  return {
    app,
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
    expect(await response.json()).toMatchObject({ error: { code: 'resync_required' } });
  });

  it('shows a game with no tickets as empty without asking Aiur for an empty grant', async () => {
    const { get, buildActivity } = await setup([]);
    expect(await (await get('/snapshot')).json()).toMatchObject({ sections: { now: [], hist: [] } });
    expect(buildActivity).not.toHaveBeenCalled();
  });

  it('keeps the newest tickets when a game passes Aiur’s grant limit', async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ ticket: String(i + 1), labels: ['game:forest'] }));
    const { get, buildActivity } = await setup(many);
    await get('/snapshot');
    const { members } = buildActivity.mock.calls[0]![1] as { members: string[] };
    expect(members).toHaveLength(500);
    expect(members).not.toContain('1');
  });
});
