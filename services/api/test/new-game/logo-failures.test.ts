import { randomUUID } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { stopTarget } from '../../src/costs/controls.js';
import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import * as logoBroker from '../../src/new-game/logo-broker.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from '../helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'owner',
  displayName: 'owner',
  email: 'owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const wizard = '/api/v1/new-game/logos';
const games = '/api/v1/games';

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner]);
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  const { app } = await makeApp(deps);
  const get = (path: string) => app.request(path, { headers: asUser(owner.userId) });
  const post = (path: string, json: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(owner.userId), 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
  return { deps, get, post };
}

it('reports the hourly quota and honestly describes a later replay', async () => {
  const { deps, get, post } = await setup();
  deps.db
    .insert(schema.allowedUsers)
    .values({ email: owner.email, role: 'maker', addedBy: 'qa-health', addedAt: new Date().toISOString() })
    .run();
  const title = 'Lantern Bay';
  for (let attempt = 0; attempt < 7; attempt += 1)
    expect((await post(wizard, { title, refresh: true })).status).toBe(200);
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const request = { title, refresh: true };
  for (let attempt = 0; attempt < 6; attempt += 1) expect((await post(wizard, request)).status).toBe(202);
  const refused = { ...request, requestKey: randomUUID() };
  expect(await (await post(wizard, refused)).json()).toMatchObject({
    status: 'failed',
    reason: 'hourly_limit',
    options: [],
  });
  expect(await (await get(`${wizard}/${refused.requestKey}`)).json()).toMatchObject({ reason: 'not_queued' });
  expect(await (await post(wizard, refused)).json()).toMatchObject({ reason: 'not_queued' });
  expect(await readdir(join(workspace, '.gm-mock', 'requests'))).toHaveLength(6);
});

it('does not decode failed logo images on game or status reads', async () => {
  const { deps, get, post } = await setup();
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const title = 'Late logo';
  const { id: requestId } = await (await post(wizard, { title })).json();
  const game = await (await post(games, { title, repoVisibility: 'private', logo: { requestId } })).json();
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${requestId}.json`),
    JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }),
  );
  deps.db
    .update(schema.newGameLogoRequests)
    .set({ status: 'failed' })
    .where(eq(schema.newGameLogoRequests.id, requestId))
    .run();
  const read = vi.spyOn(logoBroker, 'readLogoOptions');
  try {
    expect((await (await get(games)).json()).games).toEqual([
      expect.objectContaining({ id: game.id, logoStatus: 'failed' }),
    ]);
    expect(await (await get(`${wizard}/${requestId}`)).json()).toMatchObject({ reason: 'not_completed' });
    expect(read).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
  }
});

it.each([
  ['daily mock cap reached (400); ask the Executor', 'daily_limit'],
  ['queued logo request expired', 'timed_out'],
  ['logo generation needs a Codex subscription session', 'service_unavailable'],
])('reports broker failure %s without exposing its receipt', async (error, reason) => {
  const { deps, get, post } = await setup();
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const { id } = await (await post(wizard, { title: 'Broker limit' })).json();
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${id}.json`),
    JSON.stringify({ ok: false, error, private: 'do not expose' }),
  );
  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect(await (await get(`${wizard}/${id}`)).json()).toEqual({ id, status: 'failed', reason, options: [] });
  }
});

it('reports a malformed receipt and a timed-out queue without guessing on later reads', async () => {
  const { deps, get, post } = await setup();
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const { id: malformed } = await (await post(wizard, { title: 'Bad receipt' })).json();
  await writeFile(join(workspace, '.gm-mock', 'done', `${malformed}.json`), '{');
  expect(await (await get(`${wizard}/${malformed}`)).json()).toMatchObject({ reason: 'invalid_response' });
  const { id } = await (await post(wizard, { title: 'Waiting logo' })).json();
  deps.db
    .update(schema.newGameLogoRequests)
    .set({ createdAt: new Date(Date.now() - 21 * 60 * 1000).toISOString() })
    .where(eq(schema.newGameLogoRequests.id, id))
    .run();
  expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({ status: 'failed', reason: 'timed_out' });
  expect(await (await get(`${wizard}/${id}`)).json()).toMatchObject({ status: 'failed', reason: 'not_completed' });
});

it('queues no picture while images are stopped, and says why (#3721)', async () => {
  const { deps, post } = await setup();
  const enqueue = vi.spyOn(logoBroker, 'enqueueLogoRequest');
  deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue');
  stopTarget(deps.db, 'images', { userId: 'u-admin' }, new Date());
  const answer = await post(wizard, { title: 'Lantern Bay', refresh: true });
  expect(await answer.json()).toMatchObject({ reason: 'paused_by_admin' });
  expect(enqueue).not.toHaveBeenCalled();
  enqueue.mockRestore();
});
