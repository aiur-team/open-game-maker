import { describe, expect, it } from 'vitest';

import {
  controlDeclSchema,
  GAME_DESCRIPTION_MAX_LENGTH,
  gameDescriptionSchema,
  gameManifestSchema,
  widgetSchema,
} from '../src/game.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const gameJson = emittedValidator('game.v1');
const manifest = () => loadJson<Record<string, unknown>>('fixtures/game.v1.json');

const control = {
  id: 'enemy.color',
  label: 'Enemy colour',
  scope: 'prefab',
  path: '/color',
  widget: { kind: 'choice', options: [{ value: 'blue', label: 'Blue' }] },
  default: 'red',
};

describe('game contract', () => {
  it.each([null, { lazy: null }, { lazy: { music: null, ambience: { mobile: null, desktop: 1024 } } }])(
    'preserves explicit defaults in existing asset budgets (%j)',
    (assetBudgets) => {
      const doc = { ...manifest(), assetBudgets };
      expect(gameManifestSchema.parse(doc).assetBudgets).toEqual(assetBudgets);
      expect(gameJson(doc)).toBe(true);
    },
  );

  it('validates declared WebAssembly requirements in both manifest validators', () => {
    const valid = { family: 'emscripten', features: ['simd', 'bulk-memory'], threads: false, webgl2: false };
    const hostedRuntime = { apiMajor: 1, minimum: '1.2.0', capabilities: ['core'] };
    expect(gameManifestSchema.safeParse({ ...manifest(), wasmRuntime: valid }).success).toBe(true);
    expect(gameJson({ ...manifest(), wasmRuntime: valid })).toBe(true);
    expect(gameManifestSchema.safeParse({ ...manifest(), runtime: hostedRuntime, wasmRuntime: valid }).success).toBe(
      true,
    );
    for (const runtime of [
      { family: 'emscripten', features: ['unknown-feature'] },
      { family: 'emscripten', threads: 'yes' },
      { family: 'emscripten', surprise: true },
    ]) {
      expect(gameManifestSchema.safeParse({ ...manifest(), wasmRuntime: runtime }).success).toBe(false);
      expect(gameJson({ ...manifest(), wasmRuntime: runtime })).toBe(false);
    }
  });

  it('accepts only explicit true for deterministic replay declaration', () => {
    expect(gameManifestSchema.safeParse({ ...manifest(), deterministic: true }).success).toBe(true);
    expect(gameManifestSchema.safeParse({ ...manifest(), deterministic: false }).success).toBe(false);
  });

  it('rejects descriptions longer than the games list limit', () => {
    expect(gameDescriptionSchema.safeParse('a'.repeat(GAME_DESCRIPTION_MAX_LENGTH)).success).toBe(true);
    expect(gameDescriptionSchema.safeParse('a'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1)).success).toBe(false);
    expect(
      gameManifestSchema.safeParse({ ...manifest(), description: 'a'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1) }).success,
    ).toBe(true);
  });
  it('rejects the self-drawn touch control opt-out', () => {
    const inputs = { actions: { move: 'stick' }, touch: 'self' };
    expect(gameManifestSchema.safeParse({ ...manifest(), inputs }).success).toBe(false);
    expect(gameJson({ ...manifest(), inputs })).toBe(false);
  });

  it('accepts named control sets with accessible labels and shared icons', () => {
    const inputs = {
      actions: { move: 'stick', attack: 'button', talk: 'button' },
      controls: {
        gameplay: {
          layout: 'stick',
          stick: 'move',
          buttons: [{ action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' }],
        },
        conversation: {
          layout: 'stick',
          stick: 'move',
          buttons: [{ action: 'talk', icon: 'use', label: 'Talk', behavior: 'hold' }],
        },
      },
    };
    expect(gameManifestSchema.safeParse({ ...manifest(), inputs }).success).toBe(true);
    expect(gameJson({ ...manifest(), inputs })).toBe(true);
    const bad = {
      ...inputs,
      controls: {
        gameplay: { layout: 'stick', buttons: [{ action: 'attack', icon: 'A', label: 'Attack', behavior: 'tap' }] },
      },
    };
    expect(gameManifestSchema.safeParse({ ...manifest(), inputs: bad }).success).toBe(false);
    expect(gameJson({ ...manifest(), inputs: bad })).toBe(false);
  });

  it('limits a build gallery to its published HTML entry', () => {
    for (const uiLibrary of ['ui-library/States.dc.html', 'ui-library/index.html']) {
      expect(gameManifestSchema.safeParse({ ...manifest(), uiLibrary }).success).toBe(true);
      expect(gameJson({ ...manifest(), uiLibrary })).toBe(true);
    }
    for (const uiLibrary of [
      '../index.html',
      'ui-library/../index.html',
      'https://example.test/index.html',
      'ui-library/index.js',
    ]) {
      expect(gameManifestSchema.safeParse({ ...manifest(), uiLibrary }).success).toBe(false);
      expect(gameJson({ ...manifest(), uiLibrary })).toBe(false);
    }
  });

  it('validates both optional loading image paths', () => {
    const loading = { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' };
    expect(gameManifestSchema.safeParse({ ...manifest(), loading }).success).toBe(true);
    expect(gameJson({ ...manifest(), loading })).toBe(true);
    expect(
      gameManifestSchema.safeParse({ ...manifest(), logoInArt: true, loading: { landscape: loading.landscape } })
        .success,
    ).toBe(true);
    expect(gameJson({ ...manifest(), logoInArt: true, loading: { landscape: loading.landscape } })).toBe(true);
    expect(gameManifestSchema.safeParse({ ...manifest(), logoInArt: 'yes' }).success).toBe(false);
    for (const invalid of [{ portrait: loading.portrait }, { ...loading, landscape: '../escape.png' }]) {
      expect(gameManifestSchema.safeParse({ ...manifest(), loading: invalid }).success).toBe(false);
      expect(gameJson({ ...manifest(), loading: invalid })).toBe(false);
    }
  });

  it('accepts compressed loading art in both contract validators', () => {
    const doc = { ...manifest(), loading: { portrait: 'media/portrait.webp', landscape: 'media/landscape.avif' } };
    expect(gameManifestSchema.safeParse(doc).success).toBe(true);
    expect(gameJson(doc)).toBe(true);
  });

  it('limits genre names and count', () => {
    expect(gameManifestSchema.safeParse({ ...manifest(), genres: ['puzzle'] }).success).toBe(true);
    expect(gameManifestSchema.safeParse({ ...manifest(), genres: ['x'.repeat(33)] }).success).toBe(false);
    expect(gameManifestSchema.safeParse({ ...manifest(), genres: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(false);
  });

  it('rejects game options with inconsistent defaults or duplicate identifiers', () => {
    const choice = { id: 'mode', label: 'Mode', kind: 'choice', default: 'a', choices: [{ value: 'a', label: 'A' }] };
    const number = { id: 'level', label: 'Level', kind: 'number', default: 2, min: 1, max: 5, step: 1 };
    expect(gameManifestSchema.safeParse({ ...manifest(), gameOptions: [choice, number] }).success).toBe(true);
    for (const gameOptions of [
      [{ ...choice, default: 'missing' }],
      [{ ...number, min: 6 }],
      [{ ...number, default: 6 }],
      [{ ...number, default: 1.5 }],
      [choice, choice],
    ])
      expect(gameManifestSchema.safeParse({ ...manifest(), gameOptions }).success).toBe(false);
  });
  it('accepts short palette item tags and rejects oversized tags', () => {
    const palette = (manifest() as { palette: { items: Record<string, unknown>[] } }).palette;
    const withTag = (tag: string) => ({
      ...manifest(),
      palette: { ...palette, items: [{ ...palette.items[0], tag }] },
    });
    expect(gameManifestSchema.safeParse(withTag('easy')).success).toBe(true);
    expect(gameJson(withTag('easy'))).toBe(true);
    expect(gameManifestSchema.safeParse(withTag('x'.repeat(33))).success).toBe(false);
    expect(gameJson(withTag('x'.repeat(33)))).toBe(false);
  });
  it('lists playable modes with a tap path each, so the playtest can reach every one', () => {
    const modes = [
      { id: 'blobs', label: 'Blobs', tap: 'Play>Endless>Play' },
      { id: 'both', label: 'Both', tap: 'Play>Endless>Both>Play' },
    ];
    expect(gameManifestSchema.parse({ ...manifest(), modes }).modes).toEqual(modes);
    expect(gameJson({ ...manifest(), modes })).toBe(true);
    for (const bad of [
      [],
      [{ id: 'a', label: 'A', tap: 'Play>>Go' }],
      [
        { id: 'a', label: 'A', tap: 'Play' },
        { id: 'a', label: 'B', tap: 'Go' },
      ],
      [{ id: 'Bad id', label: 'A', tap: 'Play' }],
    ]) {
      expect(gameManifestSchema.safeParse({ ...manifest(), modes: bad }).success).toBe(false);
    }
  });

  it('accepts the golden manifest in both Zod and the emitted JSON Schema', () => {
    expect(gameManifestSchema.safeParse(manifest()).success).toBe(true);
    expect(gameJson(manifest())).toBe(true);
  });

  it('accepts advertised scoreboards and limits a manifest to eight boards', () => {
    const board = { key: 'endless-blobs', title: 'Endless (Blobs)', order: 'desc', unit: 'points' };
    const doc = { ...manifest(), scoreboards: [board] };
    expect(gameManifestSchema.parse(doc).scoreboards).toEqual([board]);
    expect(gameJson(doc)).toBe(true);

    const overLimit = { ...doc, scoreboards: Array.from({ length: 9 }, (_, i) => ({ ...board, key: `board-${i}` })) };
    const result = gameManifestSchema.safeParse(overLimit);
    expect(result.error?.issues[0]?.path).toEqual(['scoreboards']);
    expect(gameJson(overLimit)).toBe(false);
  });

  it('rejects repeated scoreboard keys even when the titles differ', () => {
    const board = { key: 'high', title: 'High score', order: 'desc', unit: 'points' };
    const result = gameManifestSchema.safeParse({ ...manifest(), scoreboards: [board, { ...board, title: 'Other' }] });
    expect(result.error?.issues).toMatchObject([{ path: ['scoreboards'], message: 'Scoreboard keys must be unique' }]);
  });

  it('accepts an optional trusted host origin and rejects non-origin URLs', () => {
    const trusted = { ...manifest(), hostOrigin: 'https://host-a.example.test:8443' };
    expect(gameManifestSchema.safeParse(trusted).success).toBe(true);
    expect(gameJson(trusted)).toBe(true);

    for (const hostOrigin of ['https://host-a.example.test/path', 'https://user@host-a.example.test', 'file:///game']) {
      const untrusted = { ...manifest(), hostOrigin };
      expect(gameManifestSchema.safeParse(untrusted).success).toBe(false);
      expect(gameJson(untrusted)).toBe(false);
    }
  });

  it('accepts the running build save facts and rejects a negative schema', () => {
    const facts = { ...manifest(), saveSchema: 3, migratesFrom: 2 };
    expect(gameManifestSchema.safeParse(facts).success).toBe(true);
    expect(gameJson(facts)).toBe(true);
    expect(gameManifestSchema.safeParse({ ...manifest(), saveSchema: -1 }).success).toBe(false);
  });

  it('accepts only a boolean manual-slot declaration', () => {
    expect(gameManifestSchema.safeParse({ ...manifest(), manualSaveSlots: true }).success).toBe(true);
    expect(gameJson({ ...manifest(), manualSaveSlots: true })).toBe(true);
    expect(gameManifestSchema.safeParse({ ...manifest(), manualSaveSlots: 'yes' }).success).toBe(false);
    expect(gameJson({ ...manifest(), manualSaveSlots: 'yes' })).toBe(false);
  });

  it('rejects editor tools outside the host vocabulary', () => {
    const doc = { ...manifest(), tools: ['select', 'lasso'] };
    expect(gameManifestSchema.safeParse(doc).error?.issues[0]?.path).toEqual(['tools', 1]);
    expect(gameJson(doc)).toBe(false);
  });

  // Consumers render these as text; the caps bound what a game can push into host UI.
  it('caps the title at 80 and labels and hints at 200 characters', () => {
    expect(gameManifestSchema.safeParse({ ...manifest(), title: 'x'.repeat(81) }).success).toBe(false);
    const palette = (manifest() as { palette: { items: Record<string, unknown>[] } }).palette;
    const longHint = { ...palette, items: [{ ...palette.items[0], hint: 'x'.repeat(201) }] };
    expect(gameManifestSchema.safeParse({ ...manifest(), palette: longHint }).success).toBe(false);
    expect(controlDeclSchema.safeParse({ ...control, label: 'x'.repeat(201) }).success).toBe(false);
    expect(controlDeclSchema.safeParse({ ...control, help: 'x'.repeat(201) }).success).toBe(false);
  });

  it('accepts a dotted lowercase control and rejects an unstable id', () => {
    expect(controlDeclSchema.safeParse(control).success).toBe(true);
    expect(controlDeclSchema.safeParse({ ...control, id: 'EnemyColor' }).error?.issues[0]?.path).toEqual(['id']);
  });

  it('accepts selector scopes and rejects unknown ones', () => {
    expect(controlDeclSchema.safeParse({ ...control, scope: { selector: { prefab: 'skeleton' } } }).success).toBe(true);
    expect(controlDeclSchema.safeParse({ ...control, scope: 'everything' }).success).toBe(false);
  });

  it('requires count semantics and nests rule slots', () => {
    expect(widgetSchema.safeParse({ kind: 'count', min: 0, max: 9 }).success).toBe(false);
    const rule = {
      kind: 'rule',
      template: 'When [who] touches [what]',
      slots: { who: { kind: 'choice', options: [{ value: 'player', label: 'Player' }] }, what: { kind: 'lasso' } },
    };
    expect(widgetSchema.safeParse(rule).success).toBe(false);
    rule.slots.what = { kind: 'toggle' } as never;
    expect(widgetSchema.safeParse(rule).success).toBe(true);
  });
});

it('validates editor panel action identifiers in both schema forms', () => {
  const invalid = {
    ...manifest(),
    editorPanels: [{ id: 'arena', controls: [], actions: [{ id: 'bad id', label: 'Clear' }] }],
  };
  expect(gameManifestSchema.safeParse(invalid).success).toBe(false);
  expect(gameJson(invalid)).toBe(false);
});
