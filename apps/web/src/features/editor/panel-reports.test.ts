import { expect, it } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { declaredPanelState } from './panel-reports';
import { testCategories } from './shell/shell.testing';

it('keeps the panels and categories a game declares, with the controls each names, and drops the rest', () => {
  const manifest = {
    editorPanels: [{ id: 'tuning', controls: ['hero.speed'] }],
    editorCategories: testCategories,
  } as unknown as GameManifest;
  const values = { 'enemy.speed': 4, 'world.music': 'cave', 'hero.speed': 7 };
  const reports = [
    { id: 'arena', visible: false, values },
    { id: 'sound', visible: true, values },
    { id: 'tuning', visible: true, values },
    { id: 'audio', visible: true, values },
  ];
  expect(declaredPanelState(manifest, reports)).toEqual({
    arena: { visible: false, values: { 'enemy.speed': 4 } },
    sound: { visible: true, values: { 'enemy.speed': 4, 'world.music': 'cave' } },
    tuning: { visible: true, values: { 'hero.speed': 7 } },
  });
});
