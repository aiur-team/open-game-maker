import { BriefingPush, VoiceTokenResponse, type VoiceTarget } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createBranch } from '../../src/branches/service.js';
import { createGameRow } from '../../src/games/games.js';
import { voiceActor } from '../../src/voice/access.js';
import { buildBriefing, jobFor } from '../../src/voice/briefing-push.js';
import { ids, insertJob, ZONE } from '../budget/fixture.js';
import { asUser, demoteToPlayer, makeApp } from '../helpers.js';
import { worked } from './access-fixture.js';

const SECRET = 'voice-internal-secret-for-tests';
const PREVIEW = 'https://preview.example.test';
const target = {
  kind: 'game_conversation',
  game_id: ids.game,
  creator_id: ids.creator,
  session_id: 'b9d268fe-178c-4c7b-a71e-9ab813479700',
  branch_id: 'main',
} as const satisfies VoiceTarget;

async function setup() {
  const deps = worked();
  Object.assign(deps.config, {
    aiurEnabled: false,
    instanceOwnerId: ids.creator,
    gameConversationEnabled: true,
    voiceInternalSecret: SECRET,
    voiceTokenSecret: 'ogm-test-secret-0123456789abcdef0123',
    voiceWsUrl: 'wss://voice.example.test/ws/voice',
  });
  deps.registry.coreAiurClient = null;
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  deps.gameConversation = { answer };
  const { app } = await makeApp(deps);
  deps.config.previewOrigins = [PREVIEW];
  const post = (path: string, body: unknown, headers: Record<string, string>) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const token = (mode: 'token' | 'dictation-token', value: VoiceTarget = target, headers = asUser(ids.creator)) =>
    post(`/api/v1/voice/${mode}`, { target: value }, { origin: PREVIEW, ...headers });
  return { deps, answer, post, token };
}

async function expectToken(response: Response, scope: string, expectedTarget: VoiceTarget = target) {
  const result = await response.json();
  expect(response.status, JSON.stringify(result.error ?? '')).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const body = VoiceTokenResponse.parse(result);
  const claims = JSON.parse(Buffer.from(body.token.split('.')[1]!, 'base64url').toString('utf8'));
  expect(claims).toMatchObject({ scope, sub: ids.creator, target: expectedTarget });
  expect(new URL(body.url).searchParams.get('mode')).toBe(scope === 'dictate' ? 'dictate' : null);
}

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
}

it('mints owner editor chat tokens on the trusted preview with aiur off, without opening work', async () => {
  const { deps, token, answer, post } = await setup();
  await expectToken(await token('token'), 'converse');
  await expectToken(await token('dictation-token'), 'dictate');
  const branch = createBranch(deps.sqlite, { gameId: ids.game, name: 'Draft version', userId: ids.creator });
  const branchTarget = { ...target, branch_id: branch.id };
  await expectToken(await token('token', branchTarget), 'converse', branchTarget);
  expect(jobFor(deps.db, target)).toBeUndefined();
  const briefing = await buildBriefing(
    { db: deps.db, defaults: { dailyAllowanceMicroUsd: 5_000_000, creatorJobLimit: 1, resetZone: ZONE } },
    target,
  );
  expect(BriefingPush.parse(briefing)).toMatchObject({
    target_key: `game_conversation:${target.game_id}:${target.creator_id}:${target.session_id}`,
    current_task: 'Transcribe the creator',
    questions: [],
  });
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
  // The signed-in conversation endpoint remains the only way these calls can make a turn.
  const sent = await post(
    `/api/v1/games/${ids.game}/conversation/messages?branch=main`,
    { requestId: 'voice-turn-1', message: 'Hello?' },
    { ...asUser(ids.creator), origin: PREVIEW, 'x-ogm-expected-user-id': ids.creator },
  );
  expect(sent.status).toBe(200);
  expect(await sent.json()).toMatchObject({ message: 'Hello?', reply: 'Hello!', jobId: null });
  expect(answer).toHaveBeenCalledOnce();
});

it('enforces owner, fresh sign-in, expected account and branch scope before minting tokens', async () => {
  const { deps, token } = await setup();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: 'o@example.test', access: 'edit', updatedBy: ids.creator, updatedAt: 't' })
    .run();
  for (const mode of ['token', 'dictation-token'] as const) {
    await expectError(await token(mode, target, asUser(ids.other)), 403, 'not_target_creator');
    for (const userId of [ids.other, ids.admin]) {
      await expectError(
        await token(mode, { ...target, creator_id: userId }, asUser(userId)),
        403,
        'conversation_owner_only',
      );
    }
    await expectError(
      await token(mode, target, { ...asUser(ids.creator), 'x-ogm-expected-user-id': ids.other }),
      409,
      'conversation_account_changed',
    );
    await expectError(await token(mode, { ...target, branch_id: 'missing' }), 404, 'branch_not_found');
    const otherGame = createGameRow(deps.db, {
      ownerId: ids.creator,
      title: `Other ${mode}`,
      repoVisibility: 'private',
    });
    const branch = createBranch(deps.sqlite, { gameId: otherGame.id, name: 'Draft version', userId: ids.creator });
    await expectError(await token(mode, { ...target, branch_id: branch.id }), 404, 'branch_not_found');
  }
  const resolve = deps.registry.principalResolvers[0]!;
  deps.registry.principalResolvers[0] = async (c) => {
    const principal = await resolve(c);
    c.set('agentAuthenticated', false);
    return principal;
  };
  await expectError(await token('token'), 401, 'fresh_sign_in_required');
  await expectError(await token('dictation-token'), 401, 'fresh_sign_in_required');
});

it('keeps voice for a finished task whose version was deleted, as its text chat does', async () => {
  const { deps, token } = await setup();
  const deleted = { ...target, branch_id: 'deleted-version' };
  await expectError(await token('token', deleted), 404, 'branch_not_found');
  insertJob(deps, { id: 'j_old', branchId: deleted.branch_id, state: 'done' });
  await expectToken(await token('token', deleted), 'converse', deleted);
  expect(voiceActor(deps.db, deleted)).not.toBeNull();
  // Another game's work on the same branch ID gives no access here.
  const otherGame = createGameRow(deps.db, { ownerId: ids.creator, title: 'Other', repoVisibility: 'private' });
  insertJob(deps, { id: 'j_foreign', gameId: otherGame.id, branchId: 'foreign-version', state: 'done' });
  await expectError(await token('token', { ...target, branch_id: 'foreign-version' }), 404, 'branch_not_found');
  expect(voiceActor(deps.db, { ...target, branch_id: 'foreign-version' })).toBeNull();
});

it('preserves the metered gameplay boundary and refuses an unavailable conversation adapter', async () => {
  const { deps, token } = await setup();
  await expectError(
    await token('token', target, { ...asUser(ids.creator), origin: deps.config.gamesOrigin }),
    403,
    'paid_apis_off_during_gameplay',
  );
  deps.config.gameConversationEnabled = false;
  await expectError(await token('token'), 503, 'conversation_unavailable');
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = undefined;
  await expectError(await token('token'), 503, 'conversation_unavailable');
});

it('refuses all legacy host callbacks and rechecks access for briefing delivery', async () => {
  const { deps, token, answer, post } = await setup();
  await expectToken(await token('token'), 'converse');
  const headers = { 'x-ogm-internal': SECRET };
  await expectError(
    await post(
      '/internal/voice/instruct',
      { target, text: 'Build a road', idempotency_key: 'voice-1', kind: 'instruct' },
      headers,
    ),
    409,
    'voice_target_uses_browser',
  );
  await expectError(
    await post(
      '/internal/voice/transcript',
      { target, conversation_id: 'one', turn_id: 'user-1', actor: 'creator', text: 'Build a road' },
      headers,
    ),
    409,
    'voice_target_uses_browser',
  );
  await expectError(
    await post(
      '/internal/voice/command-answer',
      { target, command_id: 'choice', choice: 'yes', idempotency_key: 'voice-1' },
      headers,
    ),
    409,
    'voice_target_uses_browser',
  );
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toHaveLength(0);
  expect(voiceActor(deps.db, target)).not.toBeNull();
  deps.db.update(schema.games).set({ ownerId: ids.other }).where(eq(schema.games.id, ids.game)).run();
  expect(voiceActor(deps.db, target)).toBeNull();
  deps.db.update(schema.games).set({ ownerId: ids.creator }).where(eq(schema.games.id, ids.game)).run();
  demoteToPlayer(deps, 'c@example.test');
  expect(voiceActor(deps.db, target)).toBeNull();
});

it('gives an administrator the voice of a game somebody else owns, and an editor none', async () => {
  const { deps, token } = await setup();
  const mine = (creator_id: string) => ({ ...target, creator_id });
  const minted = await token('token', mine(ids.admin), asUser(ids.admin));
  expect(minted.status, await minted.clone().text()).toBe(200);
  expect(voiceActor(deps.db, mine(ids.admin))).toMatchObject({ userId: ids.admin, platformRole: 'admin' });
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: 'o@example.test', access: 'edit', updatedBy: ids.creator, updatedAt: '2026' })
    .run();
  await expectError(await token('token', mine(ids.other), asUser(ids.other)), 403, 'conversation_owner_only');
  expect(voiceActor(deps.db, mine(ids.other))).toBeNull();
});
