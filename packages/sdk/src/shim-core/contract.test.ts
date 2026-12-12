import type { GameManifest, SaveData } from '@ogm/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  bootMgba,
  createMgbaModule,
  withGbaKeypad,
  type MgbaBootOptions,
  type MgbaEngine,
  type MgbaSave,
} from '../shim-mgba/index.js';
import { createHostInput } from '../shim-mgba/host-input.js';
import type { ShimAdapterV1, ShimRuntimeV1 } from './contract.js';
import { SHIM_PROTOCOL_VERSION } from './contract.js';
import { withShimManifestDefaults } from './manifest.js';

describe('Shim V1 contract', () => {
  it('types the existing mGBA seams without changing the family runtime', () => {
    type MgbaModule = ReturnType<typeof createMgbaModule<unknown>>;
    type MgbaInstance = Awaited<ReturnType<MgbaModule['mount']>>;
    type MgbaShim = ShimAdapterV1<MgbaBootOptions<unknown>, MgbaSave>;
    const reference = {
      family: 'mgba',
      protocolVersion: SHIM_PROTOCOL_VERSION,
      capabilities: { input: true, audio: true, saves: true },
      configureManifest: withGbaKeypad,
    } satisfies Omit<MgbaShim, 'boot'>;
    expect(reference.protocolVersion).toBe(1);
    expectTypeOf<Parameters<typeof bootMgba<unknown>>[0]>().toEqualTypeOf<MgbaBootOptions<unknown>>();
    expectTypeOf<{
      dispatchInput: ReturnType<typeof createHostInput>['accept'];
      setPaused: MgbaEngine['setPaused'];
      setVolume: MgbaEngine['setSettings'];
      captureSave: MgbaInstance['serialize'];
      dispose: MgbaInstance['dispose'];
    }>().toExtend<ShimRuntimeV1<MgbaSave>>();
    expectTypeOf<ReturnType<MgbaInstance['serialize']>>().toEqualTypeOf<SaveData<MgbaSave>>();
  });

  it('requires input, audio and save hooks for declared capabilities', () => {
    type InputOnly = ShimRuntimeV1<never, { input: true; audio: false; saves: false }>;
    expectTypeOf<InputOnly['dispatchInput']>().toBeFunction();
    expectTypeOf<InputOnly['setVolume']>().toEqualTypeOf<undefined>();
    expectTypeOf<InputOnly['captureSave']>().toEqualTypeOf<undefined>();
    expectTypeOf<ShimRuntimeV1['dispatchInput']>().toBeFunction();
    expectTypeOf<ShimRuntimeV1['setVolume']>().toBeFunction();
    expectTypeOf<ShimRuntimeV1['captureSave']>().toBeFunction();
  });

  it('keeps host action kinds and identifiers while retaining game labels and keyboard overrides', () => {
    const gameplay = { layout: 'dpad', buttons: [{ action: 'use', icon: 'action', label: 'Open' }] };
    const base = {
      title: 'Keeps its title',
      inputs: { actions: { use: 'axis', move: 'stick' }, controls: { gameplay } },
      controlBindings: { KeyE: 'use' },
    } as unknown as GameManifest;
    const next = withShimManifestDefaults(base, {
      actions: { use: 'button' },
      controlBindings: { KeyE: 'move', Space: 'use' },
    });
    expect(next.title).toBe(base.title);
    expect(next.inputs.actions).toEqual({ use: 'button', move: 'stick' });
    expect(next.inputs.controls?.gameplay).toEqual(gameplay);
    expect(next.controlBindings).toEqual({ KeyE: 'use', Space: 'use' });
    expect(base.inputs.actions.use).toBe('axis');
  });
});
