import { expect, it } from 'vitest';

import { hudProblems, worstContrast, type HudText } from '../src/hud.js';

const text = (over: Partial<HudText> = {}): HudText => ({
  text: 'Score 120',
  rect: { left: 150, top: 20, width: 90, height: 24 },
  fontPx: 18,
  bold: false,
  color: [255, 255, 255, 1],
  layers: [[0, 0, 0, 0.8]],
  opaque: false,
  outlined: false,
  ...over,
});
const menu = { name: 'Menu', rect: { left: 330, top: 12, width: 50, height: 50 } };

it('passes readable HUD text on a plate away from the host controls', () => {
  expect(hudProblems([text()], [menu])).toEqual([]);
});

it('fails small text, faint text over the scene, and text under a host control', () => {
  expect(hudProblems([text({ fontPx: 11 })], [])).toEqual(['text "Score 120" is 11.0 px, below 16 px']);
  // White text with no plate can sit over a white frame of the scene.
  expect(hudProblems([text({ layers: [] })], [])[0]).toMatch(/contrast 1\.00:1 is below 4\.5:1 over the scene/u);
  expect(hudProblems([text({ layers: [], outlined: true })], [])).toEqual([]);
  expect(hudProblems([text({ rect: { left: 320, top: 20, width: 40, height: 20 } })], [menu])).toEqual([
    'text "Score 120" is under the host\'s Menu control',
  ]);
});

it('judges an opaque background once and gives large text the lower floor', () => {
  const grey = text({ color: [119, 119, 119, 1], layers: [[255, 255, 255, 1]], opaque: true });
  expect(worstContrast(grey)).toBeCloseTo(4.48, 2);
  expect(hudProblems([grey], [])).toHaveLength(1);
  expect(hudProblems([{ ...grey, fontPx: 24 }], [])).toEqual([]);
});
