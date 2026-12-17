import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { acquireImportedSavePermit } from '../src/saves/imported-permits.js';
import { readSaveBody } from '../src/saves/read-save-body.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

it('rejects an imported upload without a play lease before decompressing it', async () => {
  const deps = makeDeps();
  const userId = 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV';
  const gameId = 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV';
  installUsers(deps, [
    { kind: 'user', userId, email: 'player@example.test', platformRole: 'none', capability: 'player' },
  ]);
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: userId,
      title: 'Save',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-11-02T16:00:00.000Z',
    })
    .run();
  const { app } = await makeApp(deps);
  const response = await app.request(`/api/v1/games/${gameId}/saves/auto`, {
    method: 'PUT',
    headers: {
      ...asUser(userId),
      'content-type': 'application/octet-stream',
      'content-encoding': 'gzip',
      'idempotency-key': 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV:1',
      'x-save-format': 'ogm-imported-v1',
    },
    body: new Uint8Array([1, 2, 3]),
  });
  expect(response.status).toBe(423);
  await app.request(`/api/v1/games/${gameId}/saves/lease`, {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify({ deviceId: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV', tabId: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV' }),
  });
  const first = acquireImportedSavePermit(deps, userId)!;
  const second = acquireImportedSavePermit(deps, userId)!;
  const legacy = await app.request(`/api/v1/games/${gameId}/saves/auto`, {
    method: 'PUT',
    headers: {
      ...asUser(userId),
      'content-type': 'application/octet-stream',
      'content-encoding': 'gzip',
      'idempotency-key': 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV:2',
    },
    body: new Uint8Array([1, 2, 3]),
  });
  expect(legacy.status).toBe(429);
  first();
  second();
});

it('bounds concurrent imports per user and per API instance', () => {
  const instance = {};
  const first = acquireImportedSavePermit(instance, 'one');
  expect(first).toBeTypeOf('function');
  const second = acquireImportedSavePermit(instance, 'one');
  expect(second).toBeTypeOf('function');
  expect(acquireImportedSavePermit(instance, 'one')).toBeUndefined();
  const others = ['two', 'three'].map((user) => acquireImportedSavePermit(instance, user));
  expect(others.every(Boolean)).toBe(true);
  expect(acquireImportedSavePermit(instance, 'five')).toBeUndefined();
  first!();
  const next = acquireImportedSavePermit(instance, 'five');
  expect(next).toBeTypeOf('function');
  next!();
  second!();
  others.forEach((release) => release!());
});

it('cancels a stalled upload rather than holding a save permit indefinitely', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start: () => undefined, cancel });
  const request = new Request('http://127.0.0.1/save', { method: 'PUT', body, duplex: 'half' } as RequestInit);
  await expect(readSaveBody(request, 1024, 10)).rejects.toMatchObject({ status: 408, code: 'save_upload_timeout' });
  expect(cancel).toHaveBeenCalledOnce();
});
