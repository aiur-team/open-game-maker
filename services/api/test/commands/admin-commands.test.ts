import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AiurClient, CreatorAnswer } from '@ogm/aiur-client';
import { createWorkEventLog } from '@ogm/builder';
import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { answerOnce } from '../../src/commands/answer-once.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// Every administrator has the instance owner's rights in Commands, the inbox and the task list (#4915).
const user = (userId: string, platformRole: 'none' | 'admin' | 'qa', capability: 'creator' | 'player' = 'creator') => ({
  kind: 'user' as const,
  userId,
  platformRole,
  capability,
  email: `${userId}@example.test`,
});
const nobodyElse = ['maker', 'qa', 'player'];

function setup() {
  const deps = makeDeps();
  deps.config.instanceOwnerId = 'owner';
  installUsers(deps, [
    user('owner', 'none'),
    user('admin', 'admin'),
    user('maker', 'none'),
    user('qa', 'qa'),
    user('player', 'none', 'player'),
  ]);
  return deps;
}

afterEach(() => vi.unstubAllEnvs());

it('gives a second administrator the same inbox and task list, and one answer counts for both', async () => {
  const dir = testTempDir('admin-commands-');
  mkdirSync(join(dir, 'round'));
  writeFileSync(
    join(dir, 'round', 'card.json'),
    JSON.stringify({
      title: 'Boss timer',
      repo: 'instance/games',
      ticket: 21,
      kind: 'question',
      question: 'Should the boss wait?',
      options: ['Wait', 'Attack at once'],
    }),
  );
  vi.stubEnv('OGM_REVIEW_CARDS_DIR', dir);
  const deps = setup();
  deps.config.aiurEnabled = false;
  deps.config.instanceRepo = { owner: 'instance', name: 'games' };
  deps.registry.coreAiurClients = [];
  const events = createWorkEventLog(deps.db);
  const message = vi.fn(async (ref: WorkRef, text: string, key: string) => {
    events.record(ref, 'message.posted', { key, text });
    return { ref, key, generation: 1, applied: true, at: new Date().toISOString() };
  });
  const read = async () => ({ state: 'in_progress', held: false, blocked: false, reasons: [], updatedAt: '' });
  deps.registry.workRunner = { message, read, history: async () => [] } as unknown as WorkRunner;
  const { app } = await makeApp(deps);
  const list = async (as: string, path: string) => {
    const response = await app.request(`/api/v1/me/${path}`, { headers: asUser(as) });
    return { status: response.status, page: response.status === 200 ? await response.json() : null };
  };

  for (const path of ['core-commands', 'tasks', 'commands']) {
    const owned = await list('owner', path);
    expect(owned.status, path).toBe(200);
    expect(await list('admin', path), path).toEqual(owned);
    for (const as of nobodyElse) expect((await list(as, path)).status, `${as}: ${path}`).toBe(403);
  }
  expect((await list('admin', 'tasks')).page.tasks).toHaveLength(1);

  const [card] = (await list('admin', 'core-commands')).page.commands;
  const answer = (as: string, option = 0) =>
    app.request(`/api/v1/core/commands/${card.decision_id}/answer`, {
      method: 'POST',
      headers: { ...asUser(as), 'content-type': 'application/json' },
      body: JSON.stringify({ version: card.version, option_id: card.options[option].id }),
    });
  for (const as of nobodyElse) expect((await answer(as)).status, as).toBe(403);
  expect(message).not.toHaveBeenCalled();
  expect((await answer('admin')).status).toBe(200);
  expect(message).toHaveBeenCalledOnce();
  // The owner still had the card open: another choice is refused, the same one is fine, and the worker hears one answer.
  expect((await answer('owner', 1)).status).toBe(409);
  expect((await answer('owner')).status).toBe(200);
  expect(message).toHaveBeenCalledOnce();
  expect((await list('owner', 'core-commands')).page.commands).toEqual([]);
});

it('refuses an answer that aiur takes after somebody else’s', async () => {
  const answerAsCreator = vi.fn().mockResolvedValue(undefined);
  const answered = (id: string) => vi.fn().mockResolvedValue({ answer: { actor: { kind: 'operator', id } } });
  const send = (winner: string) =>
    answerOnce({ answerAsCreator, decision: answered(winner) } as unknown as AiurClient, 'd', {
      principal: 'admin',
    } as CreatorAnswer);
  await expect(send('owner')).rejects.toMatchObject({ status: 409 });
  await expect(send('admin')).resolves.toBeUndefined();
});

it('keeps the Executor’s thread with the instance owner, whether aiur is on or off', async () => {
  for (const aiurEnabled of [true, false]) {
    const deps = setup();
    deps.config.aiurEnabled = aiurEnabled;
    const executorThreadMessages = vi.fn().mockResolvedValue({ messages: [], next_after: 0, queued: [] });
    deps.registry.coreAiurClient = { executorThreadMessages } as unknown as AiurClient;
    const { app } = await makeApp(deps);
    const read = async (as: string) =>
      (await app.request('/api/v1/me/executor/thread/messages', { headers: asUser(as) })).status;
    for (const as of ['admin', ...nobodyElse]) expect(await read(as), as).toBe(403);
    expect(executorThreadMessages).not.toHaveBeenCalled();
    expect(await read('owner')).toBe(200);
  }
});
