import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { serve } from '@hono/node-server';
import { afterEach, expect, it, vi } from 'vitest';

import { createCommitApp } from '../src/server.js';
import type { CommitOp, CommitResult } from '../src/types.js';
import { contextWith, fakeRequest } from './helpers.js';

const closing: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const close of closing.splice(0)) close();
});

const create = { kind: 'create_game', gameId: 'g_lantern', slug: 'lantern', templateRef: 'game-2d@1' };
const plain = { ...create, visibility: 'private', ownRepository: true };
const op = { ...plain, importFrom: 'someone/lantern-game' };
const made: CommitResult = { ok: true, sha: 'a'.repeat(40), repository: { owner: 'studio', name: 'lantern' } };
const tooLarge: CommitResult = {
  ...{ ok: false, original: true },
  verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'This repository is too large to import.' }] },
};

/** The service on a real port: only there does it notice that whoever asked has gone. */
async function world() {
  const { repos, ...operations } = contextWith(fakeRequest(() => ({})).request);
  const serviceToken = 't'.repeat(32);
  const execute = vi.fn<(asked: CommitOp) => Promise<CommitResult>>(async () => made);
  const append = vi.fn(async () => undefined);
  const app = createCommitApp({ serviceToken, operations, repos, audit: { append }, execute });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  closing.push(() => server.close());
  if (!server.listening) await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/internal/commit`;
  const send = (body: object = op, signal?: AbortSignal, token = serviceToken) => {
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', connection: 'close' };
    return fetch(url, { method: 'POST', headers, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  };
  const ask = async (body?: object) => {
    const response = await send(body);
    return [response.status, await response.json()] as const;
  };
  /** Somebody asks, gives up, and only then the operation ends. */
  const giveUp = async (body: object, outcome: CommitResult | Error) => {
    const { promise, resolve, reject } = Promise.withResolvers<CommitResult>();
    const before = append.mock.calls.length;
    const started = execute.mock.calls.length + 1;
    execute.mockImplementationOnce(() => promise);
    const waiting = new AbortController();
    const gone = expect(send(body, waiting.signal)).rejects.toThrow();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(started));
    waiting.abort();
    await gone;
    await new Promise((done) => setTimeout(done, 50));
    if (outcome instanceof Error) reject(outcome);
    else resolve(outcome);
    await vi.waitFor(() => expect(append.mock.calls.length).toBeGreaterThan(before));
    await new Promise((done) => setTimeout(done, 20));
    execute.mockClear();
  };
  return { ask, send, giveUp, execute };
}

it('gives the failure of an import that nobody waited for to the next request, once', async () => {
  const { ask, send, giveUp, execute } = await world();
  for (const [outcome, answer] of [
    [tooLarge, [200, tooLarge]],
    [new Error('git fetch failed'), [502, { error: 'import_stopped' }]],
  ] as const) {
    await giveUp(op, outcome);
    expect((await send(op, undefined, 'x'.repeat(32))).status).toBe(401);
    expect(await ask({ ...op, gameId: 'g_other' })).toEqual([200, made]);
    execute.mockClear();
    expect(await ask()).toEqual(answer);
    expect(execute).not.toHaveBeenCalled();
    expect(await ask()).toEqual([200, made]);
    expect(execute).toHaveBeenCalledTimes(1);
  }
});

it('keeps nothing else: a success, a failure that was heard, another operation, or for long', async () => {
  const { ask, giveUp, execute } = await world();
  await giveUp(op, made);
  expect(await ask()).toEqual([200, made]);
  expect(execute).toHaveBeenCalledTimes(1);

  execute.mockResolvedValueOnce(tooLarge);
  expect(await ask()).toEqual([200, tooLarge]);
  expect(await ask()).toEqual([200, made]);

  await giveUp(plain, tooLarge);
  expect(await ask(plain)).toEqual([200, made]);

  await giveUp(op, tooLarge);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 + 1 });
  expect(await ask()).toEqual([200, made]);
});
