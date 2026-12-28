import { afterEach, expect, it } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { usesEditorShell } from './GameEditor';
import { testCategories, testControls } from './shell/shell.testing';
import { unfilledSlots, type EditorSlots } from './shell/slots';

const manifest = (editorCategories?: unknown[]) =>
  ({ controls: testControls, editorCategories }) as unknown as GameManifest;
const Module = () => null;
const every: Partial<EditorSlots> = {
  ...{ tools: Module, assets: Module, test: Module, controls: Module },
  ...{ sound: Module, settings: Module, properties: Module, scenes: Module },
};

afterEach(() => localStorage.clear());

it('keeps the v1 editor for a game without categories', () => {
  expect(usesEditorShell(undefined)).toBe(false);
  expect(usesEditorShell(manifest())).toBe(false);
});

it('keeps the v1 editor until every place the categories use has its module', () => {
  expect(unfilledSlots(testCategories, testControls, {}).sort()).toEqual(
    ['assets', 'controls', 'properties', 'settings', 'sound', 'test', 'tools'].sort(),
  );
  expect(usesEditorShell(manifest(testCategories), {})).toBe(false);
  for (const slot of Object.keys(every)) {
    if (slot === 'scenes') continue; /* this game has none */
    expect(usesEditorShell(manifest(testCategories), { ...every, [slot]: undefined }), `without ${slot}`).toBe(false);
  }
  expect(usesEditorShell(manifest(testCategories), { ...every, scenes: undefined })).toBe(true);
});

it('keeps the v1 editor for a game with a look chip, whose panel does not exist yet', () => {
  const look = { id: 'look', label: 'Look', kind: 'look' as const, controls: [] };
  const [first] = testCategories;
  expect(unfilledSlots([{ ...first!, canvas: undefined, settings: undefined, subcategories: [look] }], [])).toEqual([
    'look',
  ]);
});

it('needs no module for a game with no categories', () => {
  expect(usesEditorShell(manifest([]), {})).toBe(true);
});

it('opens early only on a device set to preview it', () => {
  localStorage.setItem('ogm.editor.shell', 'preview');
  expect(usesEditorShell(manifest(testCategories), {})).toBe(true);
  expect(usesEditorShell(manifest(), {})).toBe(false);
});
