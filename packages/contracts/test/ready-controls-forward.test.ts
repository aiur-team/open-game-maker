import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { gameToHostSchema } from '../src/bridge.js';
import { gameManifestSchema } from '../src/game.js';
import { unknownControlKeys } from '../src/input.js';
import { emittedValidator } from './json-schema.js';

/*
 * Game publishes are unlimited but the web app deploys rarely, so a game can declare control keys the deployed app
 * predates. On 2026-12-10 Goblin Cellar's `position`/`dragStick` buttons made the prod app reject the whole ready
 * message and every player saw "Try again" (core #2352). The host must play such a game; builds stay strict.
 */
const ready = JSON.parse(readFileSync(new URL('../fixtures/bridge-ready.v1.json', import.meta.url), 'utf8')) as {
  payload: { manifest: Record<string, unknown> };
};

function readyWith(button: Record<string, unknown>, set: Record<string, unknown> = {}) {
  const manifest = {
    ...ready.payload.manifest,
    inputs: {
      actions: { move: 'stick', block: 'button' },
      controls: {
        gameplay: {
          layout: 'stick',
          stick: 'move',
          ...set,
          buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold', ...button }],
        },
      },
    },
  };
  return { ...ready, payload: { ...ready.payload, manifest } };
}

const bridgeJson = emittedValidator('bridge.v1');

interface ReadInputs {
  controls: Record<string, { buttons: { icon: string }[] }>;
  icons?: Record<string, string>;
}

describe('ready manifest from a game built on a newer core', () => {
  it('keeps owned-data declarations optional and forward-compatible on the wire', () => {
    const valid = { id: 'example', title: 'Example', accepts: ['folder'], detect: [{ path: 'marker' }], mount: '/RCT' };
    for (const ownedData of ['legacy value', null, { ...valid, futureField: true }]) {
      const message = {
        ...ready,
        payload: { ...ready.payload, manifest: { ...ready.payload.manifest, ownedData } },
      };
      expect(gameManifestSchema.safeParse(message.payload.manifest).success).toBe(false);
      const result = gameToHostSchema.safeParse(message);
      expect(result.success).toBe(true);
      if (result.success && result.data.t === 'ready') expect(result.data.payload.manifest.ownedData).toBeUndefined();
      expect(bridgeJson(message)).toBe(true);
    }
    const message = {
      ...ready,
      payload: { ...ready.payload, manifest: { ...ready.payload.manifest, ownedData: valid } },
    };
    const result = gameToHostSchema.safeParse(message);
    expect(result.success).toBe(true);
    if (result.success && result.data.t === 'ready') expect(result.data.payload.manifest.ownedData).toEqual(valid);
  });
  it('accepts future runtime declarations on the wire while keeping build manifests strict', () => {
    const runtime = { family: 'future-engine', features: ['memory64'], memoryMiB: 256 };
    const message = {
      ...ready,
      payload: { ...ready.payload, manifest: { ...ready.payload.manifest, wasmRuntime: runtime } },
    };
    expect(gameManifestSchema.safeParse(message.payload.manifest).success).toBe(false);
    expect(gameToHostSchema.safeParse(message).success).toBe(true);
    expect(bridgeJson(message)).toBe(true);
  });

  it.each(['browser', { engine: 'legacy' }, null])('accepts a legacy wasmRuntime value on the wire: %s', (runtime) => {
    const message = {
      ...ready,
      payload: { ...ready.payload, manifest: { ...ready.payload.manifest, wasmRuntime: runtime } },
    };
    expect(gameToHostSchema.safeParse(message).success).toBe(true);
    expect(bridgeJson(message)).toBe(true);
  });

  it('accepts control set and button keys the host does not know', () => {
    const message = readyWith({ grip: 'north', later: { any: 1 } }, { haptic: 'strong' });
    expect(gameToHostSchema.safeParse(message).success).toBe(true);
    expect(bridgeJson(message)).toBe(true);
  });

  it('still rejects a wrong type on a key the host knows', () => {
    expect(gameToHostSchema.safeParse(readyWith({ behavior: 'double-tap' })).success).toBe(false);
    expect(gameToHostSchema.safeParse(readyWith({ side: 3 })).success).toBe(false);
    expect(gameToHostSchema.safeParse(readyWith({}, { layout: 'wheel' })).success).toBe(false);
    expect(bridgeJson(readyWith({ behavior: 'double-tap' }))).toBe(false);
  });

  it('draws the neutral action icon for an icon name the host does not know (#2395)', () => {
    const inputs = (message: unknown) => {
      const parsed = gameToHostSchema.safeParse(message);
      expect(parsed.success).toBe(true);
      return (parsed.data as unknown as { payload: { manifest: { inputs: ReadInputs } } }).payload.manifest.inputs;
    };
    const message = readyWith({ icon: 'lantern' });
    expect(inputs(message).controls.gameplay.buttons[0].icon).toBe('action');
    expect(bridgeJson(message)).toBe(true);
    const { manifest: built } = message.payload;
    const manifest = { ...built, inputs: { ...built.inputs, icons: { block: 'lantern', use: 'heart' } } };
    const declared = { ...message, payload: { ...message.payload, manifest } };
    expect(inputs(declared).icons).toEqual({ block: 'action', use: 'heart' });
    expect(bridgeJson(declared)).toBe(true);
    /* Still a short string: a wrong type on the icon key fails as before. */
    expect(gameToHostSchema.safeParse(readyWith({ icon: 3 })).success).toBe(false);
    expect(bridgeJson(readyWith({ icon: 3 }))).toBe(false);
  });

  it('leaves a button in its cluster when its position is one the host does not know (#2395)', () => {
    const message = readyWith({ position: 'top-right' });
    const parsed = gameToHostSchema.safeParse(message);
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.data)).not.toContain('top-right');
    expect(bridgeJson(message)).toBe(true);
    expect(gameToHostSchema.safeParse(readyWith({ position: 3 })).success).toBe(false);
    expect(bridgeJson(readyWith({ position: 3 }))).toBe(false);
    expect(gameManifestSchema.safeParse(message.payload.manifest).success).toBe(false);
  });

  it('accepts heart and flame icons at the mid-left and mid-right positions in a build', () => {
    const { manifest } = readyWith({ icon: 'heart', position: 'mid-left' }).payload;
    expect(gameManifestSchema.safeParse(manifest).success).toBe(true);
    const flame = readyWith({ icon: 'flame', position: 'mid-right' });
    expect(gameManifestSchema.safeParse(flame.payload.manifest).success).toBe(true);
    const parsed = gameToHostSchema.safeParse(flame);
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.data)).toContain(
      '"icon":"flame","label":"Block","behavior":"hold","position":"mid-right"',
    );
    expect(gameManifestSchema.safeParse(readyWith({ icon: 'lantern' }).payload.manifest).success).toBe(false);
  });

  it('keeps the build-time manifest strict, so a misspelt key fails the build', () => {
    const { manifest } = readyWith({ dragstick: 'move' }).payload;
    expect(gameManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it('names each ignored key so the app can note it', () => {
    const { manifest } = readyWith({ grip: 'north' }, { haptic: 'strong' }).payload;
    const controls = (m: Record<string, unknown>) => (m.inputs as { controls: Record<string, unknown> }).controls;
    expect(unknownControlKeys(controls(manifest))).toEqual(['gameplay.haptic', 'gameplay.buttons[0].grip']);
    const known = readyWith({ side: 'left', position: 'bottom-center', dragStick: 'move' }).payload.manifest;
    expect(unknownControlKeys(controls(known))).toEqual([]);
    expect(unknownControlKeys(undefined)).toEqual([]);
  });
});
