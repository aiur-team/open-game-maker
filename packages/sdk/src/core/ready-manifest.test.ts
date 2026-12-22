import { gameManifestSchema, gameToHostSchema, SDK_PROTOCOL, type EditorCategory } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { externalManifest } from '../external/boot-manifest.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { readyManifest } from './ready-manifest.js';

const editorCategories: EditorCategory[] = [
  {
    id: 'sound',
    label: 'Sound',
    icon: 'music-note',
    subcategories: [{ id: 'music', label: 'Music', kind: 'controls', controls: ['music.menus'] }],
  },
];

it.each(['module', 'external'] as const)('sends the app the categories a built %s game declares', (kind) => {
  const { module } = createCounterGame();
  const declared = gameManifestSchema.parse({ ...module.manifest, saves: false, editorCategories });
  const adapter = {
    start() {},
    pause() {},
    resume() {},
    dispose() {},
    input: { bindings: {}, disableNativeReaders: () => () => {}, release() {} },
    /* The adapter's own manifest replaces the descriptor's panels and controls. It names no categories. */
    editor: module,
  };
  const manifest =
    kind === 'module'
      ? readyManifest({ ...module, manifest: declared }, { serialize() {} } as never, false)
      : externalManifest(
          { manifest: declared, adapter, build: 'published', hostOrigin: 'https://app.test' },
          'published',
        );
  const ready = { v: 1, id: 'g-1', t: 'ready', payload: { protocol: SDK_PROTOCOL, manifest, marks: [] } };
  expect(gameToHostSchema.parse(ready)).toMatchObject({ payload: { manifest: { editorCategories } } });
});
