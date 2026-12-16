// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

const button = (root, label) => root.querySelector(`button[aria-label="${label}"]`);

it('shows an imported game beside ordinary games in the library', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  expect(button(root, 'Open The House of Loki')?.textContent).toContain('Imported · mGBA');
  expect(button(root, 'Open Blobs VS Blocks')).not.toBeNull();
  for (const [label, text] of [['Open The House of Loki', 'Imported · mGBA'], ['Open Example browser game', 'Imported · Browser']]) {
    const tagId = button(root, label).getAttribute('aria-describedby');
    expect(root.querySelector(`[id="${tagId}"]`)?.textContent).toBe(text);
  }
  expect(root.querySelector('.app-screen')?.textContent).not.toContain('Supported games');
});

it('opens runtime settings from the imported game page', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Open The House of Loki').click();
  expect(root.querySelector('.game-page')?.textContent).toContain('The House of Loki');
  expect(root.querySelector('[data-runtime-settings]')).toBeNull();
  button(root, 'Game settings').click();
  const settings = root.querySelector('[data-runtime-settings]');
  expect(settings?.textContent).toContain('mGBA');
  expect(settings?.textContent).toContain('Screen scaling');
  expect(root.querySelector('.settings-links')?.textContent).toContain('Forks');
  expect(root.querySelector('.settings-links')?.textContent).toContain('Assets');
  button(root, 'Fit to screen').click();
  expect(button(root, 'Fit to screen')?.getAttribute('aria-pressed')).toBe('true');
});

it('omits runtime controls for games that expose none, including imported games', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Open Example browser game').click();
  button(root, 'Game settings').click();
  expect(root.querySelector('.game-page')?.textContent).toContain('Imported · Browser');
  expect(root.querySelector('.settings-links')?.textContent).toContain('Activity');
  expect(root.querySelector('[data-runtime-settings]')).toBeNull();
  button(root, 'Close game').click();
  button(root, 'Open Blobs VS Blocks').click();
  button(root, 'Game settings').click();
  expect(root.querySelector('.detail-body')?.textContent).not.toContain('Imported');
  expect(root.querySelector('.settings-links')?.textContent).toContain('Activity');
  expect(root.querySelector('[data-runtime-settings]')).toBeNull();
});

it('keeps the selected game and setting across preview sizes', () => {
  const root = preview('ImportedGame1384R2.dc.html');
  button(root, 'Open The House of Loki').click();
  button(root, 'Game settings').click();
  button(root, 'Fit to screen').click();
  button(root, 'Desktop preview').click();
  expect(root.querySelector('.app-screen')?.dataset.layout).toBe('desktop');
  expect(root.querySelector('.game-page')?.textContent).toContain('The House of Loki');
  expect(button(root, 'Fit to screen')?.getAttribute('aria-pressed')).toBe('true');
  button(root, 'Phone preview').click();
  expect(root.querySelector('.app-screen')?.dataset.layout).toBe('phone');
});

it('returns focus to the selected game after closing it', () => {
  const root = preview('ImportedGame1384R2.dc.html', {}, document);
  for (const label of ['Open The House of Loki', 'Open Blobs VS Blocks', 'Open Example browser game']) {
    button(root, label).focus();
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
  for (const [group, label] of [['Preview size', 'Desktop'], ['Preview screen', 'Game page'], ['Preview screen', 'Runtime settings'], ['Preview screen', 'No runtime controls'], ['Preview screen', 'Library'], ['Preview size', 'Phone']]) {
    toolbarButton(group, label).focus();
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
  const canvas = JSON.parse(readFileSync(resolve(import.meta.dirname, 'project/canvas.json'), 'utf8'));
  const prior = 'SupportedGames1384.dc.html';
  const current = 'ImportedGame1384R2.dc.html';
  expect(canvas.boards[prior].title).toContain('superseded');
  expect(canvas.boards[current].page).toBe('games');
  expect(canvas.order.indexOf(current)).toBe(canvas.order.indexOf(prior) + 1);
});
