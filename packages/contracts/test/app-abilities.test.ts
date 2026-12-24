import { describe, expect, it } from 'vitest';

import { APP_ABILITIES, builtGameManifestSchema, gameManifestSchema } from '../src/index.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const gameJson = emittedValidator('game.v1');

describe('manifest appAbilities', () => {
  it('keeps older manifests without appAbilities valid and accepts known abilities', () => {
    const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
    expect(APP_ABILITIES).toContain('textEntry.touch');
    expect(gameManifestSchema.parse(manifest).appAbilities).toBeUndefined();
    expect(gameJson(manifest)).toBe(true);

    const withAbility = { ...manifest, appAbilities: ['textEntry.touch'] };
    expect(gameManifestSchema.parse(withAbility).appAbilities).toEqual(['textEntry.touch']);
    expect(gameJson(withAbility)).toBe(true);
  });

  it('refuses unknown, duplicate, or malformed ability entries', () => {
    const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
    for (const bad of [['textEntry.unknown'], 'textEntry.touch', [123]]) {
      expect(gameManifestSchema.safeParse({ ...manifest, appAbilities: bad }).success).toBe(false);
      expect(gameJson({ ...manifest, appAbilities: bad })).toBe(false);
      expect(builtGameManifestSchema.parse({ ...manifest, appAbilities: bad }).appAbilities).toBeUndefined();
    }
    expect(
      gameManifestSchema.safeParse({ ...manifest, appAbilities: ['textEntry.touch', 'textEntry.touch'] }).success,
    ).toBe(false);
  });
});
