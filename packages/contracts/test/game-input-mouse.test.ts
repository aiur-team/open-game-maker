import { describe, expect, it } from 'vitest';

import { hostGameInputSchema } from '../src/game-input.js';
import { builtGameManifestSchema, gameManifestSchema } from '../src/game.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const gameJson = emittedValidator('game.v1');
const manifest = () => loadJson<Record<string, { actions: Record<string, string> }>>('fixtures/game.v1.json');
const withMouse = (mouse: unknown) => {
  const doc = manifest();
  return { ...doc, inputs: { ...doc.inputs, mouse } };
};

/* `gm build`, `gm publish`, the API's build check and the app's bridge all read the manifest through these (#4546). */
describe('inputs.mouse', () => {
  it('accepts a game that plays with the mouse itself and rejects any other value', () => {
    const doc = withMouse('game');
    expect(gameManifestSchema.parse(doc).inputs.mouse).toBe('game');
    expect(builtGameManifestSchema.parse(doc).inputs.mouse).toBe('game');
    expect(hostGameInputSchema.parse(doc.inputs).mouse).toBe('game');
    expect(gameJson(doc)).toBe(true);

    const other = withMouse('yes');
    expect(gameManifestSchema.safeParse(other).error?.issues[0]?.path).toEqual(['inputs', 'mouse']);
    expect(builtGameManifestSchema.safeParse(other).success).toBe(false);
    expect(gameJson(other)).toBe(false);
    /* The app plays a build from a newer core that knows another mode, with the mouse as before. */
    expect(hostGameInputSchema.parse(other.inputs).mouse).toBeUndefined();
  });
});
