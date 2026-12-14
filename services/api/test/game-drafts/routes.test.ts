import { readFileSync } from 'node:fs';

import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { getChatRuntime } from '../../src/build-chat/routes.js';
import { insertChatRow } from '../../src/build-chat/store.js';
import { sweepExpiredDrafts } from '../../src/game-drafts/cleanup.js';
import { createGameRow } from '../../src/games/games.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { DraftDispatchUnknown, DraftScopeNotDispatched } from '../../src/new-game/draft-assistant.js';
import { markPendingDispatch, pendingDispatches } from '../../src/game-drafts/pending-dispatch.js';

const user = {
  kind: 'user' as const,
  userId: 'u_draft-owner',
  platformRole: 'none' as const,
  capability: 'creator' as const,
  email: 'owner@example.test',
};
const choices = {
  genre: 'platformer',
  vibe: 'cozy',
  family: 'chunky-low-poly',
  world: 'floating islands',
  players: 'single',
  pov: 'isometric',
};
const agreed = JSON.parse(
  readFileSync(new URL('../../../../packages/contracts/fixtures/scope/agreed.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [user]);
  let latestDraftId = '';
  const create = vi.fn(async ({ draftId }: { draftId: string }) => {
    latestDraftId = draftId;
    return { repo: 'owner/instance', ticket: '42' };
  });
  const close = vi.fn().mockResolvedValue(undefined);
  const transcript = vi.fn(async () => [
    {
      body: `\`\`\`ogm-scope\n${JSON.stringify({ ...agreed, session_id: latestDraftId })}\n\`\`\``,
      turn_id: 'turn-1',
      role: 'assistant',
    },
  ]);
  deps.registry.draftScopeAssistant = { create, close, transcript };
  return { deps, create, close, ...(await makeApp(deps)) };
}

describe('temporary game drafts', () => {
  it('releases a reservation after a crash before dispatch was attempted', async () => {
    const { deps, close } = await setup();
    const draft = gameDrafts.create(deps.db, {
      creatorId: user.userId,
      choices,
    });
    deps.db
      .insert(schema.draftBudget)
      .values({
        draftId: draft.id,
        userId: user.userId,
        capMicroUsd: 1_000_000,
        startedAt: new Date().toISOString(),
      })
      .run();
    gameDrafts.attachTicket(deps.db, draft.id, 'instance/games', null);
    markPendingDispatch(deps.db, draft.id, 'instance/games');
    close.mockRejectedValueOnce(new Error('no matching issue'));
    await sweepExpiredDrafts(deps);
    expect(pendingDispatches(deps.db)).toEqual([]);
    expect(deps.db.select().from(schema.draftBudget).all()).toEqual([]);
    expect(gameDrafts.get(deps.db, draft.id)).toBeNull();
  }, 120_000);
  it('returns not found if a draft is removed while its transcript loads', async () => {
    const { app, deps } = await setup();
    const created = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    const { draftId } = (await created.json()) as { draftId: string };
    let release!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const called = new Promise<void>((resolve) => {
      started = resolve;
    });
    deps.registry.draftScopeAssistant!.transcript = async () => {
      started();
      await waiting;
      return [];
    };
    const response = app.request(`/api/v1/game-drafts/${draftId}`, { headers: asUser(user.userId) });
    await called;
    gameDrafts.delete(deps.db, draftId);
    release();
    expect((await response).status).toBe(404);
  }, 120_000);
  it('persists an indeterminate dispatch and retries cancellation before releasing its reservation', async () => {
    const { app, deps, create, close } = await setup();
    create.mockRejectedValueOnce(new DraftDispatchUnknown('42', new Error('ack lost')));
    close.mockRejectedValueOnce(new Error('daemon unavailable'));
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(response.status).toBe(503);
    const [pending] = pendingDispatches(deps.db);
    expect(pending).toMatchObject({ repo: 'instance/games', ticket: '42' });
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).toBeNull();
    await sweepExpiredDrafts(deps);
    expect(close).toHaveBeenLastCalledWith({ repo: 'instance/games', ticket: '42', draftId: pending!.draftId });
    expect(pendingDispatches(deps.db)).toEqual([]);
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).not.toBeNull();
  }, 120_000);
  it('checks another draft while a cancellation is stalled', async () => {
    const { app, deps, create, close } = await setup();
    create.mockImplementation(async ({ draftId }) => ({
      repo: 'owner/instance',
      ticket: draftId.endsWith('a') ? '41' : '42',
    }));
    for (let i = 0; i < 2; i++) {
      expect(
        (
          await app.request('/api/v1/game-drafts', {
            method: 'POST',
            headers: { ...asUser(user.userId), 'content-type': 'application/json' },
            body: JSON.stringify({ choices }),
          })
        ).status,
      ).toBe(201);
    }
    const checked: string[] = [];
    let unblock!: () => void;
    const stalled = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    deps.registry.draftScopeAssistant!.usageAvailable = vi.fn(async ({ ticket }) => {
      checked.push(ticket);
      return false;
    });
    close.mockImplementationOnce(async () => stalled);
    const sweep = sweepExpiredDrafts(deps);
    await vi.waitFor(() => expect(checked).toHaveLength(2), { timeout: 10_000 });
    unblock();
    await sweep;
  }, 120_000);
  it('stops a reserved draft if usage coverage becomes unavailable', async () => {
    const { app, deps, close } = await setup();
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(response.status).toBe(201);
    const { draftId } = (await response.json()) as { draftId: string };
    deps.registry.draftScopeAssistant!.usageAvailable = vi.fn().mockResolvedValue(false);
    close.mockRejectedValueOnce(new Error('cancel unavailable'));
    await sweepExpiredDrafts(deps);
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).toBeNull();
    await sweepExpiredDrafts(deps);
    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', ticket: '42', draftId });
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).not.toBeNull();
  }, 120_000);
  it('blocks agent routes until a legacy draft worker is confirmed stopped', async () => {
    const { app, deps, close } = await setup();
    const draft = gameDrafts.create(deps.db, {
      creatorId: user.userId,
      choices,
    });
    gameDrafts.attachTicket(deps.db, draft.id, 'owner/instance', null);
    close.mockRejectedValueOnce(new Error('cancel unavailable'));
    expect((await app.request(`/api/v1/game-drafts/${draft.id}`, { headers: asUser(user.userId) })).status).toBe(503);
    await sweepExpiredDrafts(deps);
    expect((await app.request(`/api/v1/game-drafts/${draft.id}`, { headers: asUser(user.userId) })).status).toBe(503);
    await sweepExpiredDrafts(deps);
    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', draftId: draft.id });
    expect((await app.request(`/api/v1/game-drafts/${draft.id}`, { headers: asUser(user.userId) })).status).toBe(404);
  }, 120_000);
  it('does not release a draft reservation while dispatch is still in flight', async () => {
    const { app, deps, create, close } = await setup();
    let release!: () => void;
    let started!: (id: string) => void;
    const seen = new Promise<string>((resolve) => {
      started = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    create.mockImplementationOnce(async ({ draftId }) => {
      started(draftId);
      await pending;
      return { repo: 'owner/instance', ticket: '42' };
    });
    const creation = app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    const draftId = await seen;
    const abandon = app.request(`/api/v1/game-drafts/${draftId}/abandon`, {
      method: 'POST',
      headers: asUser(user.userId),
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(close).not.toHaveBeenCalled();
    expect(deps.db.select().from(schema.draftBudget).get()).toMatchObject({ settledAt: null });
    release();
    expect((await creation).status).toBe(201);
    expect((await abandon).status).toBe(204);
    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', ticket: '42', draftId });
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).not.toBeNull();
  }, 60_000);
  it('releases the reservation when the agent was definitely not dispatched', async () => {
    const { app, deps, create, close } = await setup();
    create.mockRejectedValueOnce(new DraftScopeNotDispatched('cap unavailable'));
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(response.status).toBe(503);
    expect(deps.db.select().from(schema.draftBudget).all()).toEqual([]);
    expect(close).not.toHaveBeenCalled();
  }, 60_000);
  it('atomically reserves the per-user budget before starting concurrent draft agents', async () => {
    const { app, deps, create } = await setup();
    const start = () =>
      app.request('/api/v1/game-drafts', {
        method: 'POST',
        headers: { ...asUser(user.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ choices }),
      });
    const responses = await Promise.all([start(), start(), start(), start()]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 201, 201, 402]);
    expect(create).toHaveBeenCalledTimes(3);
    expect(deps.db.select().from(schema.draftBudget).all()).toHaveLength(3);
  }, 60_000);
  it('starts scope chat without creating a games row or per-game daemon', async () => {
    const { deps, app, create } = await setup();
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });

    expect(response.status).toBe(201);
    const result = (await response.json()) as { draftId: string; jobId: string };
    expect(result.jobId).toBe(`draft:${result.draftId}`);
    expect(deps.db.select().from(schema.games).all()).toEqual([]);
    expect(deps.db.select().from(schema.gameDaemons).all()).toEqual([]);
    expect(create).toHaveBeenCalledWith({
      draftId: result.draftId,
      choices,
      hardCapMicroUsd: expect.any(Number),
      beforeDispatch: expect.any(Function),
    });
  });

  it('enables draft quick replies for the command owner', async () => {
    const { deps, app, create } = await setup();
    deps.config.instanceOwnerId = user.userId;
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });

    expect(response.status).toBe(201);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ offerQuickReplies: true }));
  });

  it('does not spend a new-game unit when scope drafts are abandoned', async () => {
    const { app, create } = await setup();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const started = await app.request('/api/v1/game-drafts', {
        method: 'POST',
        headers: { ...asUser(user.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ choices }),
      });
      expect(started.status).toBe(201);
      const { draftId } = (await started.json()) as { draftId: string };
      expect(
        (await app.request(`/api/v1/game-drafts/${draftId}/abandon`, { method: 'POST', headers: asUser(user.userId) }))
          .status,
      ).toBe(204);
    }
    expect(create).toHaveBeenCalledTimes(3);
  }, 120_000);

  it('deletes a draft and closes its shared scope ticket when the creator leaves', async () => {
    const { deps, app, close } = await setup();
    const started = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    const { draftId } = (await started.json()) as { draftId: string };

    const response = await app.request(`/api/v1/game-drafts/${draftId}/abandon`, {
      method: 'POST',
      headers: asUser(user.userId),
    });

    expect(response.status).toBe(204);
    expect(deps.db.select().from(schema.gameDrafts).all()).toEqual([]);
    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', ticket: '42', draftId });
  });

  it('keeps a cleanup handle when assistant creation and immediate close both fail', async () => {
    const { deps, app, create, close } = await setup();
    create.mockRejectedValueOnce(new Error('dispatch failed'));
    close.mockRejectedValueOnce(new Error('close failed'));

    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });

    expect(response.status).toBe(503);
    const [draft] = deps.db.select().from(schema.gameDrafts).all();
    expect(draft).toMatchObject({ ticketRepo: 'instance/games', ticketNumber: null });
    expect(deps.db.select().from(schema.draftBudget).get()).toMatchObject({ settledAt: null });
    expect(close).toHaveBeenCalledWith({ repo: 'instance/games', draftId: draft!.id });
  });

  it('sweeps expired drafts after closing their shared assistant ticket', async () => {
    const { deps, close } = await setup();
    const expiredAt = new Date('2026-11-19T12:00:00.000Z');
    const draft = gameDrafts.create(deps.db, {
      creatorId: user.userId,
      choices,

      at: expiredAt,
    });
    gameDrafts.attachTicket(deps.db, draft.id, 'owner/instance', 42, expiredAt.toISOString());
    const jobId = `draft:${draft.id}`;
    insertChatRow(deps.sqlite, { id: 'm_expired', jobId, actor: 'creator', kind: 'text', text: 'temporary scope' });
    deps.sqlite
      .prepare('INSERT INTO build_chat_workspaces (workspace_root, job_id, pinned_at) VALUES (?, ?, ?)')
      .run('/tmp/expired-draft', jobId, '2026-11-19T12:00:00.000Z');
    deps.sqlite
      .prepare(
        'INSERT INTO build_chat_attachments (id, job_id, creator_id, kind, name, mime, blob_hash, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'a_expired',
        jobId,
        user.userId,
        'text',
        'scope.txt',
        'text/plain',
        'blob_hash',
        1,
        '2026-11-19T12:00:00.000Z',
      );

    const promotedDraft = gameDrafts.create(deps.db, {
      creatorId: user.userId,
      choices,

      at: expiredAt,
    });
    gameDrafts.attachTicket(deps.db, promotedDraft.id, 'owner/instance', 43, expiredAt.toISOString());
    gameDrafts.agree(deps.db, promotedDraft.id, { ...agreed, session_id: promotedDraft.id }, expiredAt.toISOString());
    const game = createGameRow(deps.db, {
      ownerId: user.userId,
      title: 'Finished bakery',
      repoVisibility: 'private',
    });
    gameDrafts.attachGame(deps.db, promotedDraft.id, game.id, expiredAt.toISOString());
    gameDrafts.complete(deps.db, promotedDraft.id, expiredAt.toISOString());
    const promotedJobId = `draft:${promotedDraft.id}`;
    insertChatRow(deps.sqlite, {
      id: 'm_promoted',
      jobId: promotedJobId,
      actor: 'creator',
      kind: 'text',
      text: 'Keep the lanterns bright.',
    });

    const attachedDraft = gameDrafts.create(deps.db, {
      creatorId: user.userId,
      choices,

      at: expiredAt,
    });
    gameDrafts.attachTicket(deps.db, attachedDraft.id, 'owner/instance', 44, expiredAt.toISOString());
    gameDrafts.agree(deps.db, attachedDraft.id, { ...agreed, session_id: attachedDraft.id }, expiredAt.toISOString());
    const attachedGame = createGameRow(deps.db, {
      ownerId: user.userId,
      title: 'Attached bakery',
      repoVisibility: 'private',
    });
    gameDrafts.attachGame(deps.db, attachedDraft.id, attachedGame.id, expiredAt.toISOString());

    await sweepExpiredDrafts(deps, new Date('2026-11-20T13:00:00.000Z'));
    await sweepExpiredDrafts(deps, new Date('2026-11-20T13:01:00.000Z'));

    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', ticket: '42', draftId: draft.id });
    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', ticket: '43', draftId: promotedDraft.id });
    expect(close).toHaveBeenCalledWith({ repo: 'owner/instance', ticket: '44', draftId: attachedDraft.id });
    expect(close).toHaveBeenCalledTimes(3);
    expect(deps.db.select().from(schema.gameDrafts).all()).toMatchObject([
      { id: promotedDraft.id, status: 'promoted', gameId: game.id, ticketRepo: null, ticketNumber: null },
      { id: attachedDraft.id, status: 'agreed', gameId: attachedGame.id, ticketRepo: null, ticketNumber: null },
    ]);
    expect(
      deps.db
        .select()
        .from(schema.games)
        .all()
        .map(({ id }) => id),
    ).toEqual([game.id, attachedGame.id]);
    expect(deps.sqlite.prepare('SELECT id FROM build_chat_messages').all()).toEqual([{ id: 'm_promoted' }]);
    expect(deps.sqlite.prepare('SELECT id FROM build_chat_attachments').all()).toEqual([]);
    expect(deps.sqlite.prepare('SELECT workspace_root FROM build_chat_workspaces').all()).toEqual([]);
  });

  it('keeps an expired draft when ticket closure fails so a later sweep can retry', async () => {
    const { deps, close } = await setup();
    const draft = gameDrafts.create(deps.db, {
      creatorId: user.userId,
      choices,

      at: new Date('2026-11-19T12:00:00.000Z'),
    });
    gameDrafts.attachTicket(deps.db, draft.id, 'owner/instance', 42, '2026-11-19T12:00:00.000Z');
    close.mockRejectedValueOnce(new Error('close unavailable'));

    await sweepExpiredDrafts(deps, new Date('2026-11-20T13:00:00.000Z'));

    expect(deps.db.select().from(schema.gameDrafts).all()).toHaveLength(1);
    await sweepExpiredDrafts(deps, new Date('2026-11-20T13:01:00.000Z'));
    expect(deps.db.select().from(schema.gameDrafts).all()).toEqual([]);
  });

  it('stores an agreed scope from the shared assistant before any game exists', async () => {
    const { deps, app } = await setup();
    const started = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    const { draftId } = (await started.json()) as { draftId: string };

    const response = await app.request(`/api/v1/game-drafts/${draftId}`, { headers: asUser(user.userId) });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sessionId: draftId,
      status: 'agreed',
      scope: { session_id: draftId },
    });
    expect(deps.db.select().from(schema.games).all()).toEqual([]);
  });

  it('accepts a corrected scope from the newest assistant reply', async () => {
    const { deps, app } = await setup();
    const headers = asUser(user.userId);
    const started = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(started.status).toBe(201);
    const { draftId } = (await started.json()) as { draftId: string };
    const malformed = { body: '```ogm-scope\n{\n```', turn_id: 'turn-1', role: 'assistant' };
    const corrected = {
      body: `\`\`\`ogm-scope\n${JSON.stringify({ ...agreed, session_id: draftId })}\n\`\`\``,
      turn_id: 'turn-2',
      role: 'assistant',
    };
    const assistant = deps.registry.draftScopeAssistant!;
    assistant.transcript = vi.fn().mockResolvedValueOnce([malformed]).mockResolvedValue([corrected, malformed]);
    const poll = () => app.request(`/api/v1/game-drafts/${draftId}`, { headers });

    expect(await (await poll()).json()).toMatchObject({ status: 'open' });
    expect(await (await poll()).json()).toMatchObject({ status: 'agreed', scope: { session_id: draftId } });
  });

  it('delivers new assistant transcript rows once through the draft chat', async () => {
    const { app, deps } = await setup();
    deps.registry.chatJobs = createChatJobDirectory(deps.db);
    const greetingAt = '2026-11-27T00:00:00Z';
    const initial = [
      { body: 'Which camera fits?', turn_id: 'question', role: 'assistant', timestamp: 'unavailable' },
      { body: 'I want a bakery game.', turn_id: 'request', role: 'user' },
      { body: 'Internal tool output', turn_id: 'tool', role: 'tool' },
      { body: 'Unclassified transcript row', turn_id: 'unknown' },
      { body: 'Tell me about the game.', turn_id: null, role: 'assistant', timestamp: greetingAt },
    ];
    const followUp = { body: 'Would a top-down view work?', turn_id: null, role: 'assistant' };
    deps.registry.draftScopeAssistant!.transcript = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue([followUp, ...initial]);
    const headers = asUser(user.userId);
    const started = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(started.status).toBe(201);
    const { draftId, jobId } = (await started.json()) as { draftId: string; jobId: string };
    insertChatRow(deps.sqlite, {
      id: `m_${'a'.repeat(32)}`,
      jobId,
      actor: 'agent',
      kind: 'text',
      text: 'Unclassified row from an earlier draft poll',
    });
    const wake = vi.fn();
    const unsubscribe = getChatRuntime(deps).hub.subscribe(jobId, wake);
    try {
      for (let poll = 0; poll < 3; poll += 1) {
        expect((await app.request(`/api/v1/game-drafts/${draftId}`, { headers })).status).toBe(200);
      }
      const history = await app.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat/messages`, { headers });
      expect(history.status).toBe(200);
      const wireId = expect.stringMatching(/^m_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
      expect(await history.json()).toMatchObject({
        messages: [
          { id: wireId, at: greetingAt, actor: 'agent', text: 'Tell me about the game.' },
          { id: wireId, actor: 'agent', text: 'Which camera fits?' },
          { id: wireId, actor: 'agent', text: 'Would a top-down view work?' },
        ],
      });
      expect(wake).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });

  it('promotes a finished draft idempotently and refuses to abandon it', async () => {
    const { deps, app, close } = await setup();
    const started = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    const { draftId } = (await started.json()) as { draftId: string };
    expect((await app.request(`/api/v1/game-drafts/${draftId}`, { headers: asUser(user.userId) })).status).toBe(200);
    const game = createGameRow(deps.db, {
      ownerId: user.userId,
      title: 'Moonlit Bakery',
      repoVisibility: 'private',
    });
    const attach = () =>
      app.request(`/api/v1/game-drafts/${draftId}/attach-game`, {
        method: 'POST',
        headers: { ...asUser(user.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: game.id }),
      });

    expect((await attach()).status).toBe(200);
    expect(
      (await app.request(`/api/v1/game-drafts/${draftId}/complete`, { method: 'POST', headers: asUser(user.userId) }))
        .status,
    ).toBe(204);
    expect((await attach()).status).toBe(200);
    expect(
      (await app.request(`/api/v1/game-drafts/${draftId}/complete`, { method: 'POST', headers: asUser(user.userId) }))
        .status,
    ).toBe(204);
    expect(
      (await app.request(`/api/v1/game-drafts/${draftId}/abandon`, { method: 'POST', headers: asUser(user.userId) }))
        .status,
    ).toBe(409);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'promoted', gameId: game.id });
    expect(close).not.toHaveBeenCalled();
    expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
  });

  it('preserves draft context when Finish attaches a game during abandonment cleanup', async () => {
    const { deps, app, close } = await setup();
    const started = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    const { draftId } = (await started.json()) as { draftId: string };
    gameDrafts.agree(deps.db, draftId, { ...agreed, session_id: draftId });
    insertChatRow(deps.sqlite, {
      id: 'm_racing_finish',
      jobId: `draft:${draftId}`,
      actor: 'creator',
      kind: 'text',
      text: 'Build a moonlit bakery.',
    });

    let finishClose!: () => void;
    const closing = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    close.mockReturnValueOnce(closing);
    const abandoning = app.request(`/api/v1/game-drafts/${draftId}/abandon`, {
      method: 'POST',
      headers: asUser(user.userId),
    });
    await vi.waitFor(() => expect(close).toHaveBeenCalled());

    const game = createGameRow(deps.db, {
      ownerId: user.userId,
      title: 'Moonlit bakery',
      repoVisibility: 'private',
    });
    gameDrafts.attachGame(deps.db, draftId, game.id);
    finishClose();

    expect((await abandoning).status).toBe(204);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({
      status: 'agreed',
      gameId: game.id,
      ticketRepo: null,
      ticketNumber: null,
    });
    expect(deps.sqlite.prepare('SELECT text FROM build_chat_messages').all()).toEqual([
      { text: 'Build a moonlit bakery.' },
    ]);
    expect(
      (
        await app.request(`/api/v1/game-drafts/${draftId}/complete`, {
          method: 'POST',
          headers: asUser(user.userId),
        })
      ).status,
    ).toBe(204);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'promoted', gameId: game.id });
  });
});
