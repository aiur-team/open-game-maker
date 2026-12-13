import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';

import { emittedValidator } from '../test/json-schema.js';
import { tierSchema } from './assets.js';
import { gameToHostSchema, hostToGameSchema } from './bridge.js';
import { gameManifestSchema } from './game.js';
import { portableBundleSchema } from './portable-bundle.js';
import {
  portableManifestSchema,
  profileSchema,
  PROFILES,
  RESERVED_HOST_BUTTONS,
  resolveHostButton,
} from './portable.js';

const liveGames = ['blobs', 'dusk-helm', 'goblin-cellar', 'house-of-loki', 'restorebound'];

function liveManifest(game: string): Record<string, unknown> {
  const path = new URL(`../fixtures/live-builds/manifests/${game}.json`, import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

// Portable game standard §3.2. Scoreboards are a separate, top-level declaration.
const portable = {
  standard: 1,
  targets: ['web', 'deck', 'handheld-android', 'mini'],
  requires: ['webgl2', 'dom'],
  entries: { mini: { entry: 'src/main.mini.ts', requires: ['canvas2d-subset'] } },
  render: {
    default: { api: 'webgl2', fit: 'responsive' },
    mini: { api: 'canvas2d-subset', logical: { w: 320, h: 240 }, fit: 'integer' },
  },
  sim: ['src/features/rules/**', 'src/features/cpu/**'],
  pad: { confirm: 'south', back: 'east', hardDrop: 'north', hold: 'l1', map: 'select' },
  budgets: { mini: { bundle: 25_165_824, peak: 50_331_648 } },
  text: ['initials'],
  offlineModes: ['solo', 'cpu'],
};

describe('portable contracts', () => {
  it.each(liveGames)('accepts the pinned %s manifest and validates its optional portable block', (game) => {
    const manifest = liveManifest(game);
    expect(gameManifestSchema.parse(manifest).portable).toBeUndefined();
    expect(gameManifestSchema.parse({ ...manifest, portable }).portable).toEqual(portable);

    const invalid = gameManifestSchema.safeParse({ ...manifest, portable: { ...portable, targets: ['psp'] } });
    expect(invalid.error?.issues).toEqual([
      expect.objectContaining({ path: ['portable', 'targets', 0], message: expect.stringContaining('psp') }),
    ]);
  });

  it('promotes the existing Blobs asset budgets and player cap', () => {
    const manifest = liveManifest('blobs');
    const parsed = gameManifestSchema.parse(manifest);
    expect(parsed.assetBudgets?.lazy?.music).toEqual({ mobile: 16_777_216, desktop: 16_777_216 });
    expect(parsed.maxPlayers).toBe(4);
    const invalid = gameManifestSchema.safeParse({
      ...manifest,
      assetBudgets: { lazy: { music: { mobile: '16777216' } } },
      maxPlayers: 0,
    });
    expect(invalid.error?.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([['assetBudgets', 'lazy', 'music', 'mobile'], ['maxPlayers']]),
    );
  });

  it('accepts only one local source entry and a leaf module name on Mini OGM entries', () => {
    const worker = { entry: 'src/mini/cpu-worker.ts', file: 'cpu-worker.mjs' };
    const mini = { ...portable.entries.mini, worker };
    const manifest = { ...portable, entries: { mini } };
    expect(portableManifestSchema.parse(manifest)).toEqual(manifest);
    expect(portableManifestSchema.safeParse({ ...portable, entries: { deck: mini } }).success).toBe(false);
    expect(
      portableManifestSchema.safeParse({
        ...manifest,
        kind: 'rom',
        rom: { system: 'gba', file: 'cart.gba', sram: 'srm' },
      }).success,
    ).toBe(false);
    for (const invalid of [
      [worker],
      { ...worker, entry: '../cpu-worker.ts' },
      { ...worker, entry: 'src/cpu-worker.css' },
      { ...worker, file: 'src/cpu-worker.mjs' },
      { ...worker, file: 'cpu..worker.mjs' },
      { ...worker, file: 'cpu-worker.js' },
    ]) {
      expect(
        portableManifestSchema.safeParse({ ...manifest, entries: { mini: { ...mini, worker: invalid } } }).success,
      ).toBe(false);
    }
  });

  it('allows worker metadata only on Mini bundles in both the runtime and emitted schema', () => {
    const bundle = portableBundleSchema.parse(
      JSON.parse(readFileSync(new URL('../fixtures/portable/bundle.json', import.meta.url), 'utf8')),
    );
    const schema = JSON.parse(
      readFileSync(new URL('../schemas/portable.bundle.v1.json', import.meta.url), 'utf8'),
    ) as object;
    const validate = new Ajv2020({ strictRequired: false, allowUnionTypes: true }).compile(schema);
    const worker = 'cpu-worker.mjs';
    for (const [candidate, valid] of [
      [bundle, true],
      [{ ...bundle, worker }, true],
      [{ ...bundle, profile: 'deck' }, true],
      [{ ...bundle, profile: 'deck', worker }, false],
    ] as const) {
      expect(portableBundleSchema.safeParse(candidate).success).toBe(valid);
      expect(validate(candidate)).toBe(valid);
    }
  });

  it('accepts a declared GBA cart and requires native cart paths to stay inside the game', () => {
    const manifest = liveManifest('house-of-loki');
    const rom = {
      standard: 1,
      targets: ['mini'],
      kind: 'rom',
      rom: { system: 'gba', file: 'public/rom/HouseOfLoki.gba', sram: 'srm' },
    };
    expect(gameManifestSchema.parse({ ...manifest, portable: rom }).portable).toEqual(rom);
    for (const file of ['../HouseOfLoki.gba', '/HouseOfLoki.gba', 'public/bad\\Cart.gba', 'other.nes']) {
      const invalid = gameManifestSchema.safeParse({
        ...manifest,
        portable: { ...rom, rom: { ...rom.rom, file } },
      });
      expect(invalid.error?.issues[0]?.path).toEqual(['portable', 'rom', 'file']);
    }
    expect(gameManifestSchema.safeParse({ ...manifest, portable: { ...rom, rom: undefined } }).success).toBe(false);
    expect(gameManifestSchema.safeParse({ ...manifest, portable: { ...rom, kind: 'ogm' } }).success).toBe(false);
  });

  it('defines the five standard profiles and the mini asset tier', () => {
    expect(Object.keys(PROFILES).sort()).toEqual([...profileSchema.options].sort());
    expect(profileSchema.options).toEqual(['web', 'mini', 'handheld-linux', 'handheld-android', 'deck']);
    expect(PROFILES.mini.capabilities).toContain('canvas2d-subset');
    expect(PROFILES.mini.capabilities).not.toContain('webgl2');
    expect(PROFILES.mini.capabilities).not.toContain('dom');
    expect(PROFILES.deck.screen).toEqual({ w: 1280, h: 800 });
    expect(tierSchema.parse('mini')).toBe('mini');
  });

  it('resolves legacy aliases while reserving Start for the host', () => {
    expect(resolveHostButton('a')).toBe('south');
    expect(RESERVED_HOST_BUTTONS).toContain('start');
    const manifest = liveManifest('blobs');
    for (const button of ['a', 'start']) {
      const invalid = gameManifestSchema.safeParse({ ...manifest, portable: { ...portable, pad: { pause: button } } });
      expect(invalid.error?.issues[0]?.path).toEqual(['portable', 'pad', 'pause']);
    }
  });

  it('accepts the documented Blobs D-pad bindings on the Flip', () => {
    const pad = { left: 'left', right: 'right', softDrop: 'down', hardDrop: 'up' };
    const manifest = { ...liveManifest('blobs'), portable: { ...portable, pad } };

    expect(gameManifestSchema.parse(manifest).portable).toMatchObject({ pad });
    expect(emittedValidator('game.v1')(manifest)).toBe(true);
  });

  it('accepts the House of Loki native cart declaration without a portable renderer', () => {
    const cartridge = {
      standard: 1,
      kind: 'rom',
      targets: ['mini'],
      rom: { system: 'gba', file: 'HouseOfLoki.gba', sram: 'srm' },
    };
    const manifest = { ...liveManifest('house-of-loki'), portable: cartridge };
    const validate = emittedValidator('game.v1');

    expect(gameManifestSchema.parse(manifest).portable).toEqual(cartridge);
    expect(validate(manifest)).toBe(true);

    const invalid = { ...manifest, portable: { ...cartridge, rom: { ...cartridge.rom, file: '../cart.gba' } } };
    expect(gameManifestSchema.safeParse(invalid).success).toBe(false);
    expect(validate(invalid)).toBe(false);
  });
});

describe('portable bridge', () => {
  const suspend = { v: 1, id: 'suspend-1', t: 'lifecycle.suspend', payload: {} };
  const ack = { v: 1, id: 'ack-1', t: 'lifecycle.suspend.ack', replyTo: suspend.id, payload: {} };
  const quit = { v: 1, id: 'quit-1', t: 'host.quit', payload: {} };
  const textOpen = {
    v: 1,
    id: 'text-1',
    t: 'host.textEntry.open',
    payload: { kind: 'initials', maxLength: 3, charset: 'ABC', initial: 'AB' },
  };
  const textResult = {
    v: 1,
    id: 'result-1',
    t: 'host.textEntry.result',
    replyTo: textOpen.id,
    payload: { value: null },
  };

  it('carries suspend, its acknowledgement, and host quit in the right directions', () => {
    expect(hostToGameSchema.parse(suspend)).toEqual(suspend);
    expect(hostToGameSchema.parse(quit)).toEqual(quit);
    expect(gameToHostSchema.parse(ack)).toEqual(ack);
    expect(gameToHostSchema.safeParse(suspend).success).toBe(false);
    expect(gameToHostSchema.safeParse(quit).success).toBe(false);
    expect(hostToGameSchema.safeParse(ack).success).toBe(false);
    expect(gameToHostSchema.safeParse({ ...ack, replyTo: undefined }).success).toBe(false);
  });

  it('carries a typed text entry request and nullable reply', () => {
    expect(gameToHostSchema.parse(textOpen)).toEqual(textOpen);
    expect(hostToGameSchema.parse(textResult)).toEqual(textResult);
    const submitted = { ...textResult, payload: { value: 'ABC' } };
    expect(hostToGameSchema.parse(submitted)).toEqual(submitted);
    expect(gameToHostSchema.safeParse({ ...textOpen, payload: { kind: 'initials', maxLength: 0 } }).success).toBe(
      false,
    );
    expect(hostToGameSchema.safeParse({ ...textResult, payload: { value: 7 } }).success).toBe(false);
    expect(hostToGameSchema.safeParse({ ...textResult, replyTo: undefined }).success).toBe(false);
  });

  it('accepts old viewports and validates new control insets', () => {
    const safe = { top: 0, right: 0, bottom: 0, left: 0 };
    const viewport = {
      v: 1,
      id: 'viewport-1',
      t: 'viewport',
      payload: { w: 640, h: 480, dpr: 1, orientation: 'landscape', safe },
    };
    expect(hostToGameSchema.parse(viewport)).toEqual(viewport);
    const inset = { ...viewport, payload: { ...viewport.payload, controlsInset: { ...safe, bottom: 100 } } };
    expect(hostToGameSchema.parse(inset)).toEqual(inset);
    expect(
      hostToGameSchema.safeParse({ ...viewport, payload: { ...viewport.payload, controlsInset: {} } }).success,
    ).toBe(false);
  });
});
