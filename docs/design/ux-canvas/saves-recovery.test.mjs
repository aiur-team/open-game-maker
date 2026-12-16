// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { preview } from './test-preview.mjs';

const board = (state) => preview('SavesRecovery1386.dc.html', { state });
const text = (root) => root.textContent.replace(/\s+/g, ' ');

it('shows both sides of a save conflict without discarding either', () => {
  const root = board('conflict');
  expect(text(root)).toContain('This device');
  expect(text(root)).toContain('Cloud');
  expect(text(root)).toContain('Both copies are kept');
  expect(root.querySelector('a[href*="state=copy"]')?.textContent).toContain('Review');
});

it('asks before stopping sync on another device or discarding a local copy', () => {
  const takeover = board('takeover');
  expect(text(takeover)).toContain('The other device will stop syncing');
  expect(text(takeover)).toContain('Save and let it finish syncing first');
  expect(text(takeover)).toContain('Use this device');
  const discard = board('discard');
  expect(text(discard)).toContain('cannot be undone');
  expect(text(discard)).toContain('cloud save stays');
  expect(text(discard)).toContain('Keep copy');
});

it('only offers compatible history and makes restore consequences clear', () => {
  const history = board('history');
  expect(history.querySelector('[disabled]')?.textContent).toContain('Load');
  expect(text(history)).toContain('Newer version');
  expect(history.querySelector('a[href*="state=restore"]')?.textContent).toContain('Load');
  const sections = [...history.querySelectorAll('section')];
  expect(text(sections[0])).toContain('Current');
  expect(text(sections[0])).toContain('Today, 09:10');
  expect(text(sections[1])).toContain('Earlier');
  expect(text(sections[1])).not.toContain('Today, 09:10');
  expect(text(board('restore'))).toContain('unsaved progress will be replaced');
});

it('keeps the selected copy visible through restore and export confirmations', () => {
  const earlier = preview('SavesRecovery1386.dc.html?state=restore&source=previous');
  expect(text(earlier)).toContain('Yesterday, 21:44');
  const legacy = preview('SavesRecovery1386.dc.html?state=export&source=legacy');
  expect(text(legacy)).toContain('Mon, 20:15');
  expect(legacy.querySelector('a[aria-label="Back"]')?.getAttribute('href')).toContain('state=legacy');
});

it.each(['landscape', 'desktop'])('keeps %s layout and returns from history to the conflict', (layout) => {
  const initial = preview(`SavesRecovery1386.dc.html?state=conflict&layout=${layout}`);
  if (layout === 'landscape')
    expect(initial.querySelector('a[aria-label="Close"]').getAttribute('href')).toBe('PauseLandscape.dc.html');
  const open = (root, label) => {
    const href = [...root.querySelectorAll('a')].find((link) => link.textContent.trim() === label)?.getAttribute('href');
    const target = new URL(href, 'https://preview.test/project/SavesRecovery1386.dc.html');
    return preview(target.pathname.split('/').pop() + target.search);
  };
  const copy = open(initial, 'Review');
  expect(copy.querySelector('.g').style.width).toBe(layout === 'landscape' ? '844px' : '1440px');
  const history = open(initial, 'History');
  const back = new URL(history.querySelector('a[aria-label="Back"]').getAttribute('href'), 'https://preview.test/project/SavesRecovery1386.dc.html');
  expect(back.searchParams.get('state')).toBe('conflict');
  expect(back.searchParams.get('layout')).toBe(layout);
});

it('checks a copy against the game and account and requires explicit legacy attribution', () => {
  const imported = board('import');
  expect(text(board('choose'))).toContain('Choose file');
  expect(text(imported)).toContain('Matches this game');
  expect(text(imported)).toContain('Goblin Cellar');
  expect(text(imported)).toContain('player@example.com');
  expect(text(imported)).toContain('ownership cannot be verified');
  expect(text(imported)).toContain('Only import it if it belongs to you');
  expect(text(imported)).toContain('Import copy');
  const legacy = board('legacy-confirm');
  expect(text(legacy)).toContain('Only add it if it belongs to you');
  expect(text(legacy)).toContain('Add to this account');
  const error = board('error');
  expect(text(error)).toContain('could not be verified');
  expect(text(error)).toContain('Choose another file');
  expect(text(error)).not.toContain('Import copy');
});
