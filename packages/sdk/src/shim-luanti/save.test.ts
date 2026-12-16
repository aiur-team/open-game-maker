import { IMPORTED_SAVE_MAX_BYTES } from '@ogm/contracts/browser';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';

import { decodeLuantiSave, encodeLuantiSave } from './save.js';

const config = {
  gameId: 'mineclonia',
  gameRevision: 'game-rev',
  engineRevision: 'engine-rev',
  worldName: 'world',
  maxWorldBytes: 1024,
  timeoutMs: 1000,
};
const saved = {
  format: 1 as const,
  gameId: config.gameId,
  gameRevision: config.gameRevision,
  engineRevision: config.engineRevision,
  worldName: config.worldName,
  bytes: new Uint8Array([4, 5]),
};

it('round-trips world bytes and exact compatibility metadata through a binary save', async () => {
  const encoded = await encodeLuantiSave(saved);
  expect(encoded.saveSchemaVersion).toBe(1);
  expect(encoded.data).toBeInstanceOf(Uint8Array);
  await expect(decodeLuantiSave(encoded, config)).resolves.toEqual(saved);
});

it('rejects incompatible metadata, version, corrupt bytes, and oversized worlds', async () => {
  const encoded = await encodeLuantiSave(saved);
  await expect(decodeLuantiSave(encoded, { ...config, gameRevision: 'another' })).rejects.toThrow();
  await expect(decodeLuantiSave({ ...encoded, saveSchemaVersion: 2 }, config)).rejects.toThrow();
  const damaged = encoded.data.slice();
  damaged[damaged.length - 1] ^= 1;
  await expect(decodeLuantiSave({ ...encoded, data: damaged }, config)).rejects.toThrow();
  await expect(decodeLuantiSave(encoded, { ...config, maxWorldBytes: 1 })).rejects.toThrow();
});

it('accepts compatible binary saves from another iframe realm', async () => {
  const encoded = await encodeLuantiSave(saved);
  const frame = new JSDOM('', { runScripts: 'outside-only' });
  try {
    const foreign = new frame.window.Uint8Array(encoded.data);
    await expect(decodeLuantiSave({ ...encoded, data: foreign }, config)).resolves.toEqual(saved);
  } finally {
    frame.window.close();
  }
});

it('rejects oversized direct-host saves before copying their bytes', async () => {
  const Original = Uint8Array;
  const oversized = new Original(IMPORTED_SAVE_MAX_BYTES + 1);
  let copies = 0;
  vi.stubGlobal(
    'Uint8Array',
    new Proxy(Original, {
      construct(target, args, newTarget) {
        copies++;
        return Reflect.construct(target, args, newTarget);
      },
    }),
  );
  try {
    await expect(decodeLuantiSave({ saveSchemaVersion: 1, data: oversized }, config)).rejects.toThrow();
    expect(copies).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
