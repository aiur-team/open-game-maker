import { expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts';

import { manifestSource } from './manifest-source.js';

const control = (id: string, value: number) => ({
  id,
  label: id,
  scope: 'global',
  path: `/globals/${id}`,
  widget: { kind: 'slider', min: 0, max: 5 },
  default: value,
});
const chip = { id: 'rules', label: 'Rules', kind: 'controls', controls: ['game.speed'] };
const manifest = (speed: number) =>
  ({
    editorCategories: [{ id: 'rules', label: 'Rules', icon: 'dice', subcategories: [chip] }],
    controls: [control('game.speed', speed), control('game.lost', 1)],
  }) as unknown as GameManifest;

/* The host drops what it can't read without a word, so the build is the last place where its author can hear of it. */
it('stops a build whose editor is declared wrong and says where', () => {
  expect(() => manifestSource(manifest(9), {})).toThrow('controls.0.default: The default of game.speed');
});

it('warns of a setting no list shows and writes the manifest', () => {
  const warn = vi.fn();
  expect(JSON.parse(manifestSource(manifest(3), { warn }))).toEqual(manifest(3));
  expect(warn.mock.calls).toEqual([[expect.stringContaining('No list shows game.lost')]]);
});
