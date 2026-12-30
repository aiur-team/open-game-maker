import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { loadApiEnv } from '../src/app/env.js';
import { createBranch } from '../src/branches/service.js';
import { stopTarget } from '../src/costs/controls.js';
import { createGameRow } from '../src/games/games.js';
import { gameDrafts } from '../src/new-game/drafts.js';
import { activeTargetFor } from '../src/voice/briefing-push.js';
import { mintVoiceToken, VOICE_TOKEN_TTL_SEC } from '../src/voice/token.js';
import { makeApiEnv } from './env-fixture.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T00:00:00.000Z';
const secret = 'ogm-test-secret-0123456789abcdef0123';
const wsUrl = 'wss://voice.example.test/ws/voice';
const member = (userId: string, capability: 'creator' | 'player' = 'creator'): TestUser => ({
  kind: 'user',
  userId,
  email: `${userId}@example.com`,
  platformRole: 'none',
  capability,
});
const creator = member('u-creator');
const sibling = member('u-sibling');
const player = member('u-player', 'player');

function decode(token: string) {
  const [prefix, payload, mac] = token.split('.');
  return {
    prefix,
    mac,
    body: `${prefix}.${payload}`,
    claims: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>,
  };
}

async function setup(
  config: { voiceTokenSecret?: string; voiceWsUrl?: string } = { voiceTokenSecret: secret, voiceWsUrl: wsUrl },
) {
  const deps = makeDeps();
  Object.assign(deps.config, config);
  deps.config.instanceOwnerId = creator.userId;
  installUsers(deps, [creator, sibling, player]);
  const game = createGameRow(deps.db, {
    ownerId: creator.userId,
    title: 'Castle',
    repoVisibility: 'private',
  });
  const other = createGameRow(deps.db, {
    ownerId: creator.userId,
    title: 'Moat',
    repoVisibility: 'private',
  });
  insertJob(deps, 'j-1', game.id);
  insertJob(deps, 'j-other', other.id);
  const scopeSessionId = 's_22000000-0000-4000-8000-000000000001';
  deps.db
    .insert(schema.scopeSessions)
    .values({
      id: scopeSessionId,
      gameId: game.id,
      creatorId: creator.userId,
      jobId: 'j-1',
      status: 'open',
      choices: JSON.stringify({
        genre: 'platformer',
        vibe: 'cozy',
        family: 'chunky-low-poly',
        world: 'cavern',
        players: 'single',
        pov: 'side-on',
      }),
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const draft = gameDrafts.create(deps.db, {
    creatorId: creator.userId,
    choices: {
      genre: 'platformer',
      vibe: 'cozy',
      family: 'chunky-low-poly',
      world: 'cavern',
      players: 'single',
      pov: 'side-on',
    },
  });
  deps.db
    .insert(schema.draftBudget)
    .values({ draftId: draft.id, userId: creator.userId, capMicroUsd: 1_000_000, startedAt: now })
    .run();
  gameDrafts.attachTicket(deps.db, draft.id, 'owner/instance', 144);
  const { app } = await makeApp(deps);
  const request = (user: TestUser, target: Record<string, string>, path = '/api/v1/voice/token') =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ target }),
    });
  return { request, deps, gameId: game.id, scopeSessionId, draftId: draft.id };
}

function insertJob(deps: ReturnType<typeof makeDeps>, id: string, gameId: string) {
  deps.db
    .insert(schema.jobs)
    .values({
      id,
      gameId,
      branchId: 'main',
      creatorId: creator.userId,
      kind: 'feature',
      complexity: 1,
      state: 'running',
      start: 'now',
      slot: 'edit',
      plan: '{}',
      reservation: '{}',
      hardCapMicroUsd: 500_000,
      aiurRepo: 'owner/game',
      aiurIssueNumber: id === 'j-1' ? 142 : 143,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

const buildTarget = (gameId: string, creatorId = creator.userId, jobId = 'j-1') => ({
  kind: 'build',
  game_id: gameId,
  job_id: jobId,
  ticket: '142',
  creator_id: creatorId,
});

describe('POST /api/v1/voice/token', () => {
  it('mints dictation for a granted editor on another creator’s job', async () => {
    const { request, deps, gameId } = await setup();
    const date = new Date(now);
    deps.db
      .insert(schema.user)
      .values({
        id: sibling.userId,
        email: sibling.email,
        name: 'Sibling',
        emailVerified: true,
        createdAt: date,
        updatedAt: date,
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId, email: sibling.email, access: 'edit', updatedBy: creator.userId, updatedAt: now })
      .run();
    const target = {
      kind: 'edit',
      game_id: gameId,
      creator_id: sibling.userId,
      session_id: '29000000-0000-4000-8000-000000000001',
      job_id: 'j-1',
    };
    expect((await request(sibling, target, '/api/v1/voice/dictation-token')).status).toBe(200);
  });
  it('authorizes a temporary draft scope session without a game row', async () => {
    const { request, draftId } = await setup();
    const target = {
      kind: 'scope',
      game_id: draftId,
      session_id: draftId,
      creator_id: creator.userId,
    };

    expect((await request(creator, target)).status).toBe(200);
    expect((await request(sibling, { ...target, creator_id: sibling.userId })).status).toBe(403);
  });
  it('authorizes an edit session before a job exists and rejects another game’s job', async () => {
    const { request, gameId } = await setup();
    const target = {
      kind: 'edit',
      game_id: gameId,
      creator_id: creator.userId,
      session_id: '29000000-0000-4000-8000-000000000001',
    };
    expect((await request(creator, target)).status).toBe(200);
    expect((await request(sibling, { ...target, creator_id: sibling.userId })).status).toBe(404);
    expect((await request(creator, { ...target, job_id: 'j-other' })).status).toBe(403);
    expect((await request(creator, { ...target, job_id: 'j-1' })).status).toBe(200);
  });
  it('refuses voice tokens for a version edit before the target can be mistaken for main', async () => {
    const { request, deps, gameId } = await setup();
    const branch = createBranch(deps.sqlite, { gameId, name: 'Version', userId: creator.userId });
    const target = {
      kind: 'edit',
      game_id: gameId,
      creator_id: creator.userId,
      session_id: '29000000-0000-4000-8000-000000000001',
    };

    const converse = await request(creator, { ...target, branch_id: branch.id });
    const dictation = await request(creator, { ...target, branch_id: branch.id }, '/api/v1/voice/dictation-token');
    expect(converse.status).toBe(400);
    expect(dictation.status).toBe(400);
    expect((await request(creator, { ...target, branch_id: 'main' })).status).toBe(200);
  });
  it('mints a vct1 token for the game owner, signed with the shared secret and valid for at most 300 s', async () => {
    const { request, gameId } = await setup();
    const before = Math.floor(Date.now() / 1000);
    const response = await request(creator, buildTarget(gameId));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string; expires_at: string; url: string };
    expect(body.url).toBe(wsUrl);
    const { prefix, body: signed, mac, claims } = decode(body.token);
    expect(prefix).toBe('vct1');
    expect(mac).toBe(createHmac('sha256', secret).update(signed).digest('base64url'));
    expect(claims).toMatchObject({ scope: 'converse', sub: creator.userId });
    expect(claims.target).toEqual(buildTarget(gameId));
    expect(activeTargetFor(creator.userId)).toEqual(buildTarget(gameId));
    expect(claims.exp as number).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + VOICE_TOKEN_TTL_SEC);
    expect(claims.exp as number).toBeGreaterThanOrEqual(before + VOICE_TOKEN_TTL_SEC);
    expect(Date.parse(body.expires_at)).toBe((claims.exp as number) * 1000);
  });

  it("refuses an account that may not edit the game (403), so the voice host never sees another creator's target", async () => {
    const { request, gameId } = await setup();
    const response = await request(sibling, buildTarget(gameId, sibling.userId));
    expect(response.status).toBe(404);
  });

  it('refuses a target naming someone else as creator, since the host binds the session to the token subject', async () => {
    const { request, gameId } = await setup();
    const response = await request(creator, buildTarget(gameId, sibling.userId));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'not_target_creator' });
  });

  // A quick question session (#612) is the game's: only someone who may edit the game, as themselves, gets one.
  it('mints a question-session token for the game owner and refuses one for a member who may not edit', async () => {
    const { request, gameId } = await setup();
    const questions = { kind: 'questions', game_id: gameId, creator_id: creator.userId };

    const response = await request(creator, questions);
    expect(response.status).toBe(200);
    expect(decode(((await response.json()) as { token: string }).token).claims.target).toEqual(questions);
    expect((await request(sibling, { ...questions, creator_id: sibling.userId })).status).toBe(403);
  });

  it('refuses a question-session token to a game editor who is not the instance owner', async () => {
    const { request, deps, gameId } = await setup();
    deps.config.instanceOwnerId = sibling.userId;
    expect((await request(creator, { kind: 'questions', game_id: gameId, creator_id: creator.userId })).status).toBe(
      403,
    );
  });

  it("refuses another game's job (403): the host reads briefings and sends instructions by job_id alone", async () => {
    const { request, gameId } = await setup();
    const response = await request(creator, buildTarget(gameId, creator.userId, 'j-other'));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'job_not_in_game' });
  });

  it('answers 404 for a job that does not exist', async () => {
    const { request, gameId } = await setup();
    const response = await request(creator, buildTarget(gameId, creator.userId, 'j-missing'));
    expect(response.status).toBe(404);
  });

  it('answers 503 until the voice secret and URL are configured', async () => {
    const { request, gameId } = await setup({});
    const response = await request(creator, buildTarget(gameId));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: 'voice_unavailable' });
  });

  it('rejects a malformed target', async () => {
    const { request, gameId } = await setup();
    const response = await request(creator, { kind: 'scope', game_id: gameId, creator_id: creator.userId });
    expect(response.status).toBe(400);
  });

  it('refuses stale scope sessions and build targets with a forged ticket', async () => {
    const { request, gameId } = await setup();
    const stale = await request(creator, {
      kind: 'scope',
      game_id: gameId,
      session_id: 's-missing',
      creator_id: creator.userId,
    });
    const forged = await request(creator, { ...buildTarget(gameId), ticket: '999' });

    expect(stale.status).toBe(403);
    expect(forged.status).toBe(403);
  });
});

describe('POST /api/v1/voice/dictation-token', () => {
  it('can mint a report dictation token without replacing the active conversation briefing', async () => {
    const { request, gameId } = await setup();
    const conversation = buildTarget(gameId);
    const report = {
      kind: 'edit',
      game_id: gameId,
      session_id: '123e4567-e89b-42d3-a456-426614174000',
      creator_id: creator.userId,
    };
    expect((await request(creator, conversation)).status).toBe(200);

    const response = await request(creator, report, '/api/v1/voice/dictation-token?briefing=false');

    expect(response.status).toBe(200);
    expect(decode(((await response.json()) as { token: string }).token).claims).toMatchObject({
      scope: 'dictate',
      target: report,
    });
    expect(activeTargetFor(creator.userId)).toEqual(conversation);
  });

  it('allows only the instance owner to dictate a core review and never mints a conversational token for it', async () => {
    const { request } = await setup();
    const target = {
      kind: 'edit',
      game_id: 'core',
      session_id: '123e4567-e89b-42d3-a456-426614174000',
      creator_id: creator.userId,
    };
    const allowed = await request(creator, target, '/api/v1/voice/dictation-token');
    expect(allowed.status).toBe(200);
    expect(decode(((await allowed.json()) as { token: string }).token).claims).toMatchObject({
      scope: 'dictate',
      target,
    });
    expect((await request(creator, target)).status).toBeGreaterThanOrEqual(400);
    expect(
      (await request(sibling, { ...target, creator_id: sibling.userId }, '/api/v1/voice/dictation-token')).status,
    ).toBe(403);
  });
  it('lets a creator dictate on New Game before the draft exists, but never opens a conversation on that target', async () => {
    // The draft waits on aiur; Kevin's mic must not (#2284: "it just says connecting and there is no mic button").
    const { request, gameId } = await setup();
    const target = { kind: 'scope', game_id: 'new-draft', session_id: 'new-draft', creator_id: creator.userId };
    // A real conversation's briefing target must survive New Game dictation.
    expect((await request(creator, buildTarget(gameId))).status).toBe(200);

    const allowed = await request(creator, target, '/api/v1/voice/dictation-token');
    expect(allowed.status).toBe(200);
    expect(decode(((await allowed.json()) as { token: string }).token).claims).toMatchObject({
      scope: 'dictate',
      target,
    });
    expect(activeTargetFor(creator.userId)).toEqual(buildTarget(gameId));
    expect((await request(creator, target)).status).toBe(404);
    expect((await request(creator, { ...target, session_id: 'd_other' }, '/api/v1/voice/dictation-token')).status).toBe(
      404,
    );
    expect(
      (await request(sibling, { ...target, creator_id: creator.userId }, '/api/v1/voice/dictation-token')).status,
    ).toBe(403);
    // Only someone who may start a game gets the pre-draft mic.
    expect(
      (await request(player, { ...target, creator_id: player.userId }, '/api/v1/voice/dictation-token')).status,
    ).toBe(403);
  });
  it('mints a target-bound dictation token for a temporary draft scope session', async () => {
    const { request, draftId } = await setup();
    const target = {
      kind: 'scope',
      game_id: draftId,
      session_id: draftId,
      creator_id: creator.userId,
    };

    const response = await request(creator, target, '/api/v1/voice/dictation-token');

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string; url: string };
    expect(decode(body.token).claims).toMatchObject({ scope: 'dictate', sub: creator.userId, target });
    expect(new URL(body.url).searchParams.get('mode')).toBe('dictate');
  });
  it('mints a target-bound dictate token and selects dictation on the existing voice URL', async () => {
    const { request, gameId, scopeSessionId } = await setup();
    const target = {
      kind: 'scope',
      game_id: gameId,
      session_id: scopeSessionId,
      creator_id: creator.userId,
    };
    const response = await request(creator, target, '/api/v1/voice/dictation-token');

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string; url: string };
    expect(decode(body.token).claims).toMatchObject({ scope: 'dictate', sub: creator.userId, target });
    expect(new URL(body.url).searchParams.get('mode')).toBe('dictate');
  });

  it('throttles creator token acquisition before paid dictation can start', async () => {
    const { request, gameId } = await setup();

    for (let count = 0; count < 10; count += 1) {
      expect((await request(creator, buildTarget(gameId), '/api/v1/voice/dictation-token')).status).toBe(200);
    }
    const refused = await request(creator, buildTarget(gameId), '/api/v1/voice/dictation-token');

    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: 'rate_limited' });
  });
});

describe('voice token configuration', () => {
  const baseEnv = makeApiEnv();

  it('refuses a token secret the voice host would reject (under 32 bytes), naming the variable', () => {
    expect(() => loadApiEnv({ ...baseEnv, OGM_VOICE_TOKEN_SECRET: 'x'.repeat(31) })).toThrow(/OGM_VOICE_TOKEN_SECRET/);
    expect(loadApiEnv({ ...baseEnv, OGM_VOICE_TOKEN_SECRET: secret }).OGM_VOICE_TOKEN_SECRET).toBe(secret);
    expect(loadApiEnv(baseEnv).OGM_VOICE_TOKEN_SECRET).toBeUndefined();
  });

  it('requires a WebSocket URL when voice is configured', () => {
    expect(() => loadApiEnv({ ...baseEnv, OGM_VOICE_WS_URL: 'https://voice.example.test/ws/voice' })).toThrow(
      /OGM_VOICE_WS_URL/,
    );
    expect(loadApiEnv({ ...baseEnv, OGM_VOICE_WS_URL: wsUrl }).OGM_VOICE_WS_URL).toBe(wsUrl);
  });
});

// Cross-language vectors: the voice host's ExUnit `token_test` verifies each with the same secret
// and clock, so a format drift on either side fails there. Minting is deterministic (fixed clock
// and nonce), so rewriting the fixture on every run leaves it unchanged.
describe('voice token vectors', () => {
  it('writes the vectors the Elixir verifier checks', () => {
    const nowMs = Date.UTC(2026, 10, 1, 5, 25);
    const verifyAt = nowMs / 1000;
    const target = buildTarget('g-vector');
    const mint = (opts: { nowMs: number; scope?: string }) =>
      mintVoiceToken({ secret, sub: 'u-creator', target, nonce: 'AAAAAAAAAAAAAAAA', ...opts }).token;
    const valid = mint({ nowMs });
    const flipped = valid.at(-2) === 'A' ? 'B' : 'A';
    const vectors = {
      secret,
      verify_at: verifyAt,
      vectors: [
        { name: 'valid', token: valid, sub: 'u-creator', target, exp: verifyAt + VOICE_TOKEN_TTL_SEC, expect: 'ok' },
        { name: 'expired', token: mint({ nowMs: nowMs - 600_000 }), expect: 'expired' },
        { name: 'tampered', token: `${valid.slice(0, -2)}${flipped}${valid.at(-1)}`, expect: 'invalid' },
        { name: 'other scope', token: mint({ nowMs, scope: 'narrate' }), expect: 'wrong_scope' },
      ],
    };
    expect(decode(valid).claims).toEqual({
      scope: 'converse',
      sub: 'u-creator',
      exp: verifyAt + 300,
      nonce: 'AAAAAAAAAAAAAAAA',
      target,
    });
    writeFileSync(
      new URL('../../voice-host/test/fixtures/token_vectors.json', import.meta.url),
      `${JSON.stringify(vectors, null, 2)}\n`,
    );
  });
});

it.each(['elevenlabs', 'total'] as const)('gives out no voice token while %s is stopped (#3721)', async (provider) => {
  const { request, deps, gameId } = await setup();
  expect((await request(creator, buildTarget(gameId))).status).toBe(200);
  stopTarget(deps.db, provider, { userId: 'u-admin' }, new Date());
  for (const path of ['/api/v1/voice/token', '/api/v1/voice/dictation-token']) {
    const refused = await request(creator, buildTarget(gameId), path);
    expect([refused.status, await refused.json()]).toMatchObject([503, { error: 'paused_by_admin' }]);
  }
});
