import { Buffer } from 'node:buffer';

import { describe, expect, it } from 'vitest';

import { IMPORTED_SAVE_MAX_BYTES, packImportedSave, unpackImportedSave } from '../src/imported-saves.js';

const compatibility = {
  upstream: 'commit-1',
  engine: 'engine-1',
  game: 'game-1',
  mods: ['mod-1'],
  shim: 'shim-1',
  format: 'v1',
  namespace: 'main',
};

describe('imported save bundles', () => {
  it('captures file bytes before an adapter reuses its buffers', async () => {
    const bytes = new Uint8Array([1, 2]);
    const pending = packImportedSave({ saveSchemaVersion: 1, compatibility, files: [{ path: 'world', bytes }] });
    bytes[0] = 9;
    expect((await unpackImportedSave(await pending)).files[0]?.bytes).toEqual(new Uint8Array([1, 2]));
  });

  it('round trips opaque binary files and compatibility metadata', async () => {
    const input = {
      saveSchemaVersion: 2,
      compatibility,
      files: [
        { path: 'world/level.bin', bytes: new Uint8Array([0, 128, 255]) },
        { path: 'config.dat', bytes: new Uint8Array([4]) },
      ],
    };
    const encoded = await packImportedSave(input);
    expect(await unpackImportedSave(encoded)).toEqual(input);
  });

  it('keeps validated file bytes independent of a Node Buffer input', async () => {
    const bytes = new Uint8Array([0, 128, 255]);
    const encoded = Buffer.from(
      await packImportedSave({ saveSchemaVersion: 1, compatibility, files: [{ path: 'world', bytes }] }),
    );
    const decoded = await unpackImportedSave(encoded);
    encoded.fill(0);
    expect(Array.from(decoded.files[0]?.bytes ?? [])).toEqual(Array.from(bytes));
  });

  it('rejects unsafe paths, duplicate names and corrupted data', async () => {
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [{ path: '../secret', bytes: new Uint8Array() }],
      }),
    ).rejects.toThrow();
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [
          { path: 'x', bytes: new Uint8Array() },
          { path: 'x', bytes: new Uint8Array() },
        ],
      }),
    ).rejects.toThrow();
    const encoded = await packImportedSave({
      saveSchemaVersion: 1,
      compatibility,
      files: [{ path: 'x', bytes: new Uint8Array([1, 2]) }],
    });
    encoded[encoded.length - 1] ^= 1;
    await expect(unpackImportedSave(encoded)).rejects.toThrow();
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [{ path: 'C:/secret', bytes: new Uint8Array() }],
      }),
    ).rejects.toThrow();
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [
          { path: 'Save.dat', bytes: new Uint8Array() },
          { path: 'save.dat', bytes: new Uint8Array() },
        ],
      }),
    ).rejects.toThrow();
  });
});

describe('imported save bundles', () => {
  it('checks compatibility metadata and the full decoded-size limit', async () => {
    const encoded = await packImportedSave({
      saveSchemaVersion: 1,
      compatibility,
      files: [{ path: 'world', bytes: new Uint8Array(IMPORTED_SAVE_MAX_BYTES - 4096) }],
    });
    expect((await unpackImportedSave(encoded)).files[0]?.bytes.length).toBe(IMPORTED_SAVE_MAX_BYTES - 4096);
    const marker = new TextEncoder().encode('commit-1');
    const position = encoded.findIndex((_, i) => marker.every((byte, j) => encoded[i + j] === byte));
    expect(position).toBeGreaterThan(0);
    encoded[position] ^= 1;
    await expect(unpackImportedSave(encoded)).rejects.toThrow('manifest digest');
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [{ path: 'world', bytes: new Uint8Array(IMPORTED_SAVE_MAX_BYTES) }],
      }),
    ).rejects.toThrow('large');
  });

  it('rejects file paths that conflict with a containing directory', async () => {
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [
          { path: 'World', bytes: new Uint8Array() },
          { path: 'world/region/chunk.bin', bytes: new Uint8Array() },
        ],
      }),
    ).rejects.toThrow('save file path is also a directory');
  });

  it.each(['<', '>', '"', '|', '?', '*'])('rejects the nonportable filename character %s', async (character) => {
    await expect(
      packImportedSave({
        saveSchemaVersion: 1,
        compatibility,
        files: [{ path: `save${character}.bin`, bytes: new Uint8Array() }],
      }),
    ).rejects.toThrow();
  });
});
