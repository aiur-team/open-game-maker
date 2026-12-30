import { afterEach, expect, it } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { testCategories, testControls } from './shell/shell.testing';
import { editorSlots, type EditorSlots } from './shell/slots';
import { filledPlaces, unfilledSlots, usesEditorShell } from './shell/uses-shell';

const manifest = (editorCategories?: unknown[]) =>
  ({ controls: testControls, editorCategories }) as unknown as GameManifest;
const Module = () => null;
const every: Partial<EditorSlots> = {
  ...{ tools: Module, assets: Module, test: Module, controls: Module },
  ...{ sound: Module, settings: Module, properties: Module, scenes: Module },
};

afterEach(() => localStorage.clear());

it('knows the places that have a module without loading them', () => {
  const { layers: _, ...modules } = editorSlots as typeof editorSlots & { layers?: unknown };
  expect(
    Object.keys(filledPlaces)
      .filter((name) => !name.startsWith('canvas.'))
      .sort(),
  ).toEqual(Object.keys(modules).sort());
});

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

it('has a panel for a look chip', () => {
  const look = { id: 'look', label: 'Look', kind: 'look' as const, controls: [] };
  const [first] = testCategories;
  expect(unfilledSlots([{ ...first!, canvas: undefined, settings: undefined, subcategories: [look] }], [])).toEqual([]);
});

it('needs no module for a game with no categories', () => {
  expect(usesEditorShell(manifest([]), {})).toBe(true);
});

it('opens early only on a device set to preview it', () => {
  localStorage.setItem('ogm.editor.shell', 'preview');
  expect(usesEditorShell(manifest(testCategories), {})).toBe(true);
  expect(usesEditorShell(manifest(), {})).toBe(false);
});
