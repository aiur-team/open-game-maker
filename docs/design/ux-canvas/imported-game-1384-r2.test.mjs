// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

const button = (root, label) => root.querySelector(`button[aria-label="${label}"]`);

it('shows ordinary library and rail cards without import labels or icons', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  expect(root.querySelector('.library')?.textContent).not.toMatch(/Imported|mGBA/i);
  expect(root.querySelector('.library [aria-label="Import info"]')).toBeNull();
  button(root, 'Desktop preview').click();
  button(root, 'Open The House of Loki').click();
  expect(root.querySelector('.rail')?.textContent).not.toMatch(/Imported|mGBA/i);
  expect(root.querySelector('.rail [aria-label="Import info"]')).toBeNull();
});

it('opens the import sheet from the selected game and returns focus on close', () => {
  const root = preview('ImportedGame1384R2.dc.html', {}, document);
  button(root, 'Open The House of Loki').click();
  const trigger = button(root, 'Import info');
  expect(trigger?.querySelector('svg')).toBeTruthy();
  trigger.click();
  const sheet = root.querySelector('[role="dialog"][aria-labelledby="import-title"]');
  expect(sheet?.classList.contains('sheet')).toBe(true);
  expect(sheet?.textContent).toContain('Emulator');
  expect(sheet?.textContent).toContain('mGBA');
  expect(sheet?.textContent).toContain('Source');
  expect(sheet?.textContent).toContain('its-everdred/house-of-loki');
  expect(sheet?.textContent).toContain('Screen scaling');
  expect(document.activeElement).toBe(button(root, 'Close import info'));
  button(root, 'Close import info').click();
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(button(root, 'Import info'));
});

it('offers runtime controls directly in the import sheet and retains the choice', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Open The House of Loki').click();
  button(root, 'Import info').click();
  expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Screen scaling');
  expect(button(root, 'Runtime settings')).toBeNull();
  expect(button(root, 'Back to import info')).toBeNull();
  button(root, 'Fit to screen').click();
  expect(button(root, 'Fit to screen')?.getAttribute('aria-pressed')).toBe('true');
  button(root, 'Desktop preview').click();
  expect(button(root, 'Fit to screen')?.getAttribute('aria-pressed')).toBe('true');
  button(root, 'Close import info').click();
  button(root, 'Import info').click();
  expect(button(root, 'Fit to screen')?.getAttribute('aria-pressed')).toBe('true');
});

it('shows no runtime entry when unavailable and no import trigger for native games', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Open Example browser game').click();
  button(root, 'Import info').click();
  expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Browser');
  expect(root.querySelector('[role="dialog"]')?.textContent).not.toContain('Screen scaling');
  button(root, 'Close import info').click();
  button(root, 'Close game').click();
  button(root, 'Open Blobs VS Blocks').click();
  expect(button(root, 'Import info')).toBeNull();
});

it('reuses the six icon-bearing game tool tiles and excludes bespoke runtime rows', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Open The House of Loki').click();
  button(root, 'Game settings').click();
  const tiles = [...root.querySelectorAll('.mf-tiles .mf-tile')];
  expect(tiles.map((tile) => tile.textContent.trim())).toEqual(['Activity', 'Versions', 'Forks', 'Access', 'Assets', 'Source & updates']);
  expect(tiles.every((tile) => tile.querySelector('.mf-tint svg'))).toBe(true);
  expect(root.querySelector('.mf-tiles')?.textContent).not.toContain('Runtime settings');
  expect(root.querySelector('.actions .orb.go')).not.toBeNull();
  expect(root.querySelector('.actions [aria-label="Edit The House of Loki"]')).not.toBeNull();
});

it('matches the shipped game tool tile spacing', () => {
  const board = readFileSync(resolve(import.meta.dirname, 'project/ImportedGame1384R2.dc.html'), 'utf8');
  const shipped = readFileSync(resolve(import.meta.dirname, '../../../apps/web/src/features/game-menu/family/menu-family.css'), 'utf8');
  const tokens = readFileSync(resolve(import.meta.dirname, '../../../apps/web/src/glass-tokens.css'), 'utf8');
  const declarations = (source, selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return Object.fromEntries([...source.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`))[1].matchAll(/([\w-]+)\s*:\s*([^;]+);?/g)]
      .map(([, name, value]) => [name, value.replace(/\s+/g, '')]));
  };
  for (const [selector, properties] of [['.mf-tiles', ['grid-template-columns', 'gap']], ['.mf .mf-tile', ['gap', 'min-height', 'padding']]]) {
    const actual = declarations(board, selector);
    const expected = declarations(shipped, selector);
    for (const property of properties) expect(actual[property]).toBe(expected[property]);
  }
  const menuFont = tokens.match(/--ogm-component-menu-font:\s*([^;]+);/)[1]
    .replace('var(--ogm-font-display)', 'var(--display)').replace(/\s+/g, '');
  expect(declarations(board, '.mf .mf-tile').font).toBe(menuFont);
});

it('returns focus to the selected game after closing it', () => {
  const root = preview('ImportedGame1384R2.dc.html', {}, document);
  for (const label of ['Open The House of Loki', 'Open Blobs VS Blocks', 'Open Example browser game']) {
    button(root, label).click();
    expect(document.activeElement).toBe(button(root, 'Close game'));
    button(root, 'Close game').click();
    expect(document.activeElement).toBe(button(root, label));
  }
});

it('keeps focus on the preview toolbar after changing size and screen', () => {
  const root = preview('ImportedGame1384R2.dc.html', {}, document);
  const toolbarButton = (group, label) => [...root.querySelectorAll(`[aria-label="${group}"] button`)]
    .find((element) => element.textContent.trim() === label);
  for (const [group, label] of [['Preview size', 'Desktop'], ['Preview screen', 'Game page'], ['Preview screen', 'Game settings'], ['Preview screen', 'Import info'], ['Preview screen', 'No runtime controls'], ['Preview screen', 'Library'], ['Preview size', 'Phone']]) {
    toolbarButton(group, label).click();
    expect(document.activeElement).toBe(toolbarButton(group, label));
  }
});

it('allows selecting a different game from the desktop rail', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Desktop preview').click();
  button(root, 'Open The House of Loki').click();
  root.querySelector('.rail button[aria-label="Open Blobs VS Blocks"]')?.click();
  expect(root.querySelector('.detail-body h1')?.textContent).toBe('Blobs VS Blocks');
});

it('places this round beside the superseded discovery board', () => {
  const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
  const prior = 'SupportedGames1384.dc.html';
  const current = 'ImportedGame1384R2.dc.html';
  expect(canvas.boards[prior].title).toContain('superseded');
  expect(canvas.boards[current].page).toBe('games');
  expect(canvas.order.indexOf(current)).toBe(canvas.order.indexOf(prior) + 1);
});
