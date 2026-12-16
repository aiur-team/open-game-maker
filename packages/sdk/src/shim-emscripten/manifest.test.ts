import { expect, expectTypeOf, it, vi } from 'vitest';

import { bridge, manifest, message } from '../external/boot-test-fixture.js';
import { bootExternalGame } from '../external/boot.js';
import {
  createEmscriptenGameAdapter,
  emscriptenAdapter,
  emscriptenConfigV1Schema,
  emscriptenRuntimeConfigV1Schema,
  type EmscriptenConfigV1,
} from './index.js';
import { testConfig } from './test-config.js';

it('keeps the native V1 schema type while the runtime schema accepts profiles', () => {
  const native: EmscriptenConfigV1 = emscriptenConfigV1Schema.parse(testConfig);
  expectTypeOf(native.files.factory).toEqualTypeOf<string>();
  expect(emscriptenRuntimeConfigV1Schema.parse(native)).toEqual(native);
});

it('requires save-enabled games to use the external adapter', () => {
  type WithSave = EmscriptenConfigV1 & { save: NonNullable<EmscriptenConfigV1['save']> };
  expectTypeOf<WithSave>().not.toExtend<Parameters<typeof emscriptenAdapter.boot>[0]>();
});

it('declares the Emscripten runtime while preserving requested WASM features', () => {
  const original = {
    ...manifest(),
    wasmRuntime: { family: 'wasm' as const, features: ['simd' as const], threads: true },
  };
  const configured = emscriptenAdapter.configureManifest(original, testConfig);
  expect(configured.wasmRuntime).toEqual({ family: 'emscripten', features: ['simd'], threads: true });
  expect(original.wasmRuntime.family).toBe('wasm');
});

it('rejects Mini before starting the Emscripten engine', async () => {
  const config = { ...testConfig, input: {} };
  const configured = emscriptenAdapter.configureManifest({ ...manifest(), inputs: { actions: {} } }, config);
  const adapter = createEmscriptenGameAdapter(config, configured);
  const start = vi.spyOn(adapter, 'start').mockImplementation(() => undefined);
  const pending = bootExternalGame({ manifest: configured, adapter, build: 'test', hostOrigin: 'https://app.test' });
  const outcome = pending.then(
    (runtime) => {
      runtime.dispose();
      return 'unexpected successful boot';
    },
    (error: unknown) => error,
  );
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'test', playerIndex: 0, tier: 'mini' });
  expect(await outcome).toMatchObject({ message: 'Required browser feature is unavailable: WebAssembly' });
  expect(start).not.toHaveBeenCalled();
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'runtime-unsupported' }) }),
  );
  expect(bridge.close).toHaveBeenCalledOnce();
});
