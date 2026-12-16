import { webcrypto } from 'node:crypto';

import { packImportedSave, unpackImportedSave } from '@ogm/contracts/browser';
import { expect, it, onTestFinished, vi } from 'vitest';

import { bridge, launch, manifest, message } from '../external/boot-test-fixture.js';
import { createExternalStorage } from '../external/storage.js';
import { makeMemfs, storageConfig } from '../external/storage/test-fixture.js';
import { createEmscriptenExternalAdapter } from './external.js';
import { bootEmscripten } from './runtime.js';
import { testConfig } from './test-config.js';

const path = '/home/player/profile.dat';
const save = {
  saveSchemaVersion: 1,
  compatibility: storageConfig.compatibility,
  memfs: { root: '/home/player', files: ['profile.dat'] },
};
const config = { ...testConfig, input: { go: testConfig.input.jump!, start: testConfig.input.confirm! }, save };
const declared = {
  ...manifest(),
  inputs: { actions: { go: 'button' as const, start: 'button' as const, hostPause: 'button' as const } },
  saves: true,
};

function fixture() {
  const canvas = document.createElement('canvas');
  canvas.id = config.canvasId;
  document.body.append(canvas);
  onTestFinished(() => canvas.remove());
  vi.stubGlobal('crypto', webcrypto);
  const fs = makeMemfs();
  let checkpoint!: () => void;
  const adapter = createEmscriptenExternalAdapter(config, (raw, host, options) =>
    bootEmscripten(raw, host, {
      ...options,
      loadFactory: async () => ({
        default: async (factory) => {
          checkpoint = factory.ogmSaveCheckpoint;
          return {
            FS: fs,
            callMain() {
              fs.writeFile(path, Uint8Array.of(4, 5, 6));
              checkpoint();
              return 0;
            },
            _ogm_emscripten_configure() {},
            _ogm_emscripten_pause() {},
            _ogm_emscripten_audio_backend: () => 0,
            _ogm_emscripten_audio() {},
            _ogm_emscripten_resize() {},
            _ogm_emscripten_dispose() {},
            _ogm_sdl_key() {},
            _ogm_sdl_pad_button() {},
            _ogm_sdl_pad_axis() {},
          };
        },
      }),
    }),
  );
  return { adapter, fs, checkpoint: () => checkpoint() };
}

const writes = () => bridge.send.mock.calls.map(([value]) => value).filter((value) => value.t === 'save.write');

async function bytesFromWrite(index: number) {
  const packet = await vi.waitFor(() => {
    expect(writes().length).toBeGreaterThan(index);
    return writes()[index];
  });
  const bundle = await unpackImportedSave(packet.payload.data);
  return [...bundle.files.find((file) => file.path === 'memfs/profile.dat')!.bytes];
}

it('replaces a remembered checkpoint only after a compatible restore succeeds', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const storage = createExternalStorage(save);
  onTestFinished(() => storage.dispose());
  const fs = makeMemfs();
  storage.attachMemfs(fs);
  fs.writeFile(path, Uint8Array.of(4, 5, 6));
  storage.checkpointMemfs();
  fs.writeFile(path, Uint8Array.of(9));
  const bundle = (compatibility: typeof save.compatibility) =>
    packImportedSave({
      saveSchemaVersion: 1,
      compatibility,
      files: [{ path: 'memfs/profile.dat', bytes: Uint8Array.of(7, 8) }],
    });
  await expect(
    storage.restore({ saveSchemaVersion: 1, data: await bundle({ ...save.compatibility, game: 'other' }) }),
  ).rejects.toThrow(/compatibility/u);
  let captured = await unpackImportedSave((await storage.capture()).data);
  expect([...captured.files[0]!.bytes]).toEqual([4, 5, 6]);
  await storage.restore({ saveSchemaVersion: 1, data: await bundle(save.compatibility) });
  captured = await unpackImportedSave((await storage.capture()).data);
  expect([...captured.files[0]!.bytes]).toEqual([7, 8]);
});

it.each([false, true])('persists a synchronous startup checkpoint after restore=%s', async (restore) => {
  const { adapter } = fixture();
  const runtime = await launch(adapter, true, declared);
  onTestFinished(() => runtime.dispose());
  if (restore) {
    const data = await packImportedSave({
      saveSchemaVersion: 1,
      compatibility: save.compatibility,
      files: [{ path: 'memfs/profile.dat', bytes: Uint8Array.of(1, 2, 3) }],
    });
    message('save.restore', { saveSchemaVersion: 1, data });
    await vi.waitFor(() => expect(bridge.send.mock.calls.some(([item]) => item.t === 'save.restored')).toBe(true));
  }
  message('lifecycle.resume', {});
  expect(await bytesFromWrite(0)).toEqual([4, 5, 6]);
});

it('captures only closed checkpoint bytes while a later save is being written', async () => {
  const { adapter, fs, checkpoint } = fixture();
  const runtime = await launch(adapter, true, declared);
  onTestFinished(() => runtime.dispose());
  message('lifecycle.resume', {});
  expect(await bytesFromWrite(0)).toEqual([4, 5, 6]);
  fs.writeFile(path, Uint8Array.of(9));
  runtime.clock.advance(100);
  message('lifecycle.pause', {});
  expect(await bytesFromWrite(1)).toEqual([4, 5, 6]);
  message('lifecycle.resume', {});
  fs.writeFile(path, Uint8Array.of(9, 10, 11));
  checkpoint();
  expect(await bytesFromWrite(2)).toEqual([9, 10, 11]);
});

it('finishes an in-flight save before pagehide disposes the external session', async () => {
  const { adapter, fs, checkpoint } = fixture();
  const runtime = await launch(adapter, true, declared);
  onTestFinished(() => runtime.dispose());
  message('lifecycle.resume', {});
  expect(await bytesFromWrite(0)).toEqual([4, 5, 6]);
  fs.writeFile(path, Uint8Array.of(7, 8, 9));
  checkpoint();
  window.dispatchEvent(new Event('pagehide'));
  expect(await bytesFromWrite(1)).toEqual([7, 8, 9]);
  await vi.waitFor(() => expect(bridge.close).toHaveBeenCalledOnce());
});

it('reports an unsafe checkpoint without closing the game and can save again', async () => {
  const { adapter, fs, checkpoint } = fixture();
  const runtime = await launch(adapter, true, declared);
  onTestFinished(() => runtime.dispose());
  message('lifecycle.resume', {});
  expect(await bytesFromWrite(0)).toEqual([4, 5, 6]);
  fs.symlink(path);
  expect(() => checkpoint()).not.toThrow();
  expect(bridge.close).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        payload: { code: 'save_unavailable', message: 'Save failed' },
      }),
    ),
  );
  expect(bridge.close).not.toHaveBeenCalled();
  fs.unlink(path);
  fs.writeFile(path, Uint8Array.of(7, 8));
  checkpoint();
  expect(await bytesFromWrite(1)).toEqual([7, 8]);
});
