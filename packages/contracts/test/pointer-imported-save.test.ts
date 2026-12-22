import { expect, it } from 'vitest';
import { gameManifestSchema } from '../src/game.js';
import { loadJson } from './helpers.js';

it('validates imported-save compatibility alongside pointer controls', () => {
  const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
  const pointer = { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' };
  const compatibility = {
    upstream: 'commit-1',
    engine: 'engine-1',
    game: 'game-1',
    mods: [],
    shim: 'shim-1',
    format: 'v1',
    namespace: 'main',
  };
  const imported = {
    ...manifest,
    saves: true,
    saveSchema: 1,
    asyncSaves: true,
    importedSave: compatibility,
    inputs: {
      actions: { position: 'stick', primary: 'button', secondary: 'button', drag: 'button', zoom: 'axis' },
      controls: { gameplay: { layout: 'tap', kind: 'pointer', pointer, buttons: [] } },
    },
  };
  const parsed = gameManifestSchema.parse(imported);
  expect(parsed.importedSave).toEqual(compatibility);
  expect(parsed.inputs.controls?.gameplay?.pointer).toEqual(pointer);
  expect(gameManifestSchema.safeParse({ ...imported, importedSave: { ...compatibility, namespace: '' } }).success).toBe(
    false,
  );
});
