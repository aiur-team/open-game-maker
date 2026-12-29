import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { asUser, installUsers, seedAccounts, type TestUser } from './helpers.js';
import { BUILD_HASH, crash, flatWebp, ids, reportsApp } from './reports-helpers.js';

// Who a report comes from decides what it does (#1802): whoever may edit the game starts the repair in their own name,
// everyone else who can play it waits for the owner's approval.
const editor = 'u_70000000-0000-4000-8000-000000000021';
const maker = 'u_70000000-0000-4000-8000-000000000022';
const user = (userId: string, email: string): TestUser => ({
  kind: 'user',
  userId,
  platformRole: 'none',
  capability: 'creator',
  email,
});

async function setup() {
  const env = await reportsApp();
  const { app, deps } = env;
  const added = [user(editor, 'editor@example.test'), user(maker, 'maker@example.test')];
  installUsers(deps, added);
  seedAccounts(deps, added);
  const access = (email: string, gameId: string) =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId, email, access: 'edit', updatedBy: ids.owner, updatedAt: '2026-12-29' })
      .run();
  access('editor@example.test', ids.game);
  access('editor@example.test', ids.privateGame);
  const jobs = () => deps.db.select().from(schema.jobs).all();
  const reports = () => deps.db.select().from(schema.reports).all();
  const cards = async (gameId: string = ids.game) => {
    const response = await app.request(`/api/v1/games/${gameId}/commands`, { headers: asUser(ids.owner) });
    return ((await response.json()) as { commands: { decision_id: string }[] }).commands.map((c) => c.decision_id);
  };
  const staleSignIn = () => {
    deps.registry.principalResolvers = deps.registry.principalResolvers.map((resolve) => async (c) => {
      const principal = await resolve(c);
      c.set('agentAuthenticated', false);
      return principal;
    });
  };
  return { ...env, jobs, reports, cards, staleSignIn };
}

describe('a bug report by who files it', () => {
  it.each([
    ['an administrator', ids.admin],
    ['the owner', ids.owner],
    ['somebody with edit access', editor],
  ])('starts the repair at once for %s, booked on them', async (_who, userId) => {
    const { post, jobs, reports, cards } = await setup();
    const response = await post(crash(), userId);
    expect(response.status).toBe(201);
    const body = (await response.json()) as { route: string; jobId?: string };
    expect(jobs()).toEqual([expect.objectContaining({ id: body.jobId, kind: 'repair', creatorId: userId })]);
    expect(body.route).toBe('game_repair');
    expect(reports()).toEqual([expect.objectContaining({ approval: null, jobId: body.jobId })]);
    expect(await cards()).toEqual([]);
  });

  it.each([
    ['a player', ids.player, 'player'],
    ['a maker without edit access', maker, 'creator'],
  ])('waits for the owner’s approval on a card for %s', async (_who, userId, reporterType) => {
    const { post, jobs, reports, cards } = await setup();
    const response = await post(crash(), userId);
    expect(response.status).toBe(201);
    const { reportId } = (await response.json()) as { reportId: string };
    expect(jobs()).toEqual([]);
    expect(reports()).toEqual([expect.objectContaining({ approval: 'pending', reporterType, route: 'stored' })]);
    expect(await cards()).toEqual([`report:${reportId}`]);
  });

  it('stores nothing from somebody who cannot open the game', async () => {
    const { post, jobs, reports, cards } = await setup();
    for (const userId of [ids.outsider, maker]) expect((await post(crash(ids.privateGame), userId)).status).toBe(404);
    expect(reports()).toEqual([]);
    expect(jobs()).toEqual([]);
    expect(await cards(ids.privateGame)).toEqual([]);
    expect((await post(crash(ids.privateGame), editor)).status).toBe(201);
    expect(jobs()).toHaveLength(1);
  });

  it('waits for approval again once the edit access is taken away or the account becomes a player', async () => {
    const { deps, post, jobs, reports } = await setup();
    deps.db
      .update(schema.allowedUsers)
      .set({ role: 'player' })
      .where(eq(schema.allowedUsers.email, 'editor@example.test'))
      .run();
    expect((await post(crash(), editor)).status).toBe(201);
    deps.db
      .update(schema.allowedUsers)
      .set({ role: 'maker' })
      .where(eq(schema.allowedUsers.email, 'editor@example.test'))
      .run();
    deps.db.delete(schema.gameAccess).run();
    expect((await post(crash(), editor)).status).toBe(201);
    expect(reports().map(({ approval }) => approval)).toEqual(['pending', 'pending']);
    expect(jobs()).toEqual([]);
  });

  it('asks somebody with edit access for a fresh sign-in, as it asks the owner', async () => {
    const { post, jobs, reports, staleSignIn } = await setup();
    staleSignIn();
    for (const userId of [ids.owner, editor]) expect((await post(crash(), userId)).status).toBe(401);
    expect(reports()).toEqual([]);
    expect(jobs()).toEqual([]);
  });
});

// The game's own menu files the report first and then asks for the fix itself, so the conversation opens with it.
it.each([
  ['an administrator', ids.admin, 202],
  ['the owner', ids.owner, 202],
  ['somebody with edit access', editor, 202],
  ['a maker without edit access', maker, 403],
  ['a player', ids.player, 403],
])('answers the fix request that follows a report with pictures from %s', async (_who, userId, status) => {
  const { app, deps, post, reports } = await setup();
  const image = `data:image/webp;base64,${(await flatWebp()).toString('base64')}`;
  const filed = await post(
    {
      gameId: ids.game,
      buildHash: BUILD_HASH,
      text: 'stuck',
      requestKey: 'bug-menu1',
      skipRepair: true,
      captures: [{ label: 'Now', image }],
    },
    userId,
  );
  expect(filed.status).toBe(201);
  const response = await app.request('/api/v1/jobs', {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify({
      gameId: ids.game,
      branchId: 'main',
      kind: 'feature',
      complexity: 1,
      plan: {
        title: 'Bug',
        summary: 'Bug: stuck',
        scope: { included: ['Bug: stuck'], excluded: [] },
        tickets: [{ key: 'edit', skills: [], dependsOn: [], acceptanceCriteria: ['fixed'] }],
      },
      start: 'now',
      idempotencyKey: 'edit:bug-menu1',
    }),
  });
  expect(response.status).toBe(status);
  const { jobId } = (await response.json()) as { jobId?: string };
  expect(reports()[0]!.jobId).toBe(jobId ?? null);
  const pictures = deps.db.select().from(schema.buildChatAttachments).all();
  expect(pictures.map((picture) => picture.jobId)).toEqual(jobId ? [jobId] : []);
});
