import { POINTER_CONTROLS_CAPABILITY } from '@ogm/contracts/input';
import { expect, it, vi } from 'vitest';

import { adapter, bridge, launch, manifest } from './boot-test-fixture.js';
import { configureHostCapabilities } from '../core/boot-capabilities.js';
import type { SdkHostApi } from '../core/host-api.js';
import * as standalone from '../shim-mgba/standalone.js';

function pointerAdapter() {
  const fixture = adapter();
  for (const name of ['position', 'primary', 'secondary', 'drag', 'zoom'])
    fixture.engine.input.bindings[name] = vi.fn();
  const declared = {
    ...manifest(),
    inputs: {
      actions: {
        go: 'button' as const,
        start: 'button' as const,
        position: 'stick' as const,
        primary: 'button' as const,
        secondary: 'button' as const,
        drag: 'button' as const,
        zoom: 'axis' as const,
      },
      controls: {
        gameplay: {
          layout: 'tap' as const,
          kind: 'pointer' as const,
          buttons: [],
          pointer: { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' },
        },
      },
    },
  };
  return { ...fixture, declared };
}

it('refuses to start an external pointer game when the host lacks pointer controls', async () => {
  const { engine, declared, restoreNative } = pointerAdapter();
  const headlessHost = { capabilities: new Set<string>(), setCapabilities: vi.fn() } as unknown as SdkHostApi;
  expect(() => configureHostCapabilities(headlessHost, [], false, declared.inputs, true)).not.toThrow();
  expect(() => configureHostCapabilities(headlessHost, [], false, declared.inputs, false)).toThrow(/pointer controls/i);
  await expect(launch(engine, false, declared, undefined, ['host.pause'])).rejects.toThrow(
    /host with pointer controls/i,
  );
  expect(engine.start).not.toHaveBeenCalled();
  expect(engine.dispose).toHaveBeenCalledOnce();
  expect(restoreNative).toHaveBeenCalledOnce();
  expect(bridge.close).toHaveBeenCalledOnce();
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'runtime-unsupported' }) }),
  );
});

it('starts an external pointer game when the host supports pointer controls', async () => {
  const { engine, declared } = pointerAdapter();
  const runtime = await launch(engine, false, declared, undefined, [POINTER_CONTROLS_CAPABILITY]);
  expect(engine.start).toHaveBeenCalledOnce();
  runtime.dispose();
});

it('refuses a pointer-required standalone preview without host pointer controls', async () => {
  const { engine, declared, restoreNative } = pointerAdapter();
  const install = vi.spyOn(standalone, 'installStandaloneHost').mockImplementation(() => {});
  await expect(launch(engine, false, declared, undefined, [], 0, true)).rejects.toThrow(/host with pointer controls/i);
  expect(install).toHaveBeenCalledOnce();
  expect(engine.start).not.toHaveBeenCalled();
  expect(engine.dispose).toHaveBeenCalledOnce();
  expect(restoreNative).toHaveBeenCalledOnce();
});

it('keeps standalone preview available for games without pointer controls', async () => {
  const { engine } = adapter();
  const install = vi.spyOn(standalone, 'installStandaloneHost').mockImplementation(() => {});
  const runtime = await launch(engine, false, manifest(), undefined, [], 0, true);
  expect(install).toHaveBeenCalledOnce();
  expect(engine.start).toHaveBeenCalledOnce();
  runtime.dispose();
});
