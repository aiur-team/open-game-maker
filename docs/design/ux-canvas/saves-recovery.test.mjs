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

it('keeps destructive discard explicit without a separate takeover screen', () => {
  expect(text(preview('SavesRecovery1386.dc.html?state=takeover'))).toContain('Save conflict');
  expect(text(board('takeover'))).toContain('Save conflict');
  const discard = board('discard');
  expect(text(discard)).toContain('cannot be undone');
  expect(text(discard)).toContain('cloud save stays');
  expect(text(discard)).toContain('Keep copy');
});

it('loads compatible saves directly from their rows and explains the consequence', () => {
  const history = board('history');
  const rows = [...history.querySelectorAll('.sr-row')];
  expect(rows).toHaveLength(3);
  expect(rows[0].querySelector('a')?.getAttribute('href')).toBe('PlayView.dc.html?save=current');
  expect(rows[1].querySelector('a')?.getAttribute('href')).toBe('PlayView.dc.html?save=previous');
  expect(rows[2].querySelector('[disabled]')?.textContent).toContain('Load');
  expect(rows.map((row) => row.querySelector('a, button')?.getAttribute('aria-label'))).toEqual([
    'Load the save from today at 09:10',
    'Load the save from yesterday at 21:44',
    'Load the save from yesterday at 18:02',
  ]);
  expect(text(rows[2])).toContain('Newer version');
  expect(text(rows[1])).toContain('Updates on load');
  expect(text(history)).toContain('Loading replaces unsaved progress');
  const sections = [...history.querySelectorAll('section')];
  expect(text(sections[0])).toContain('Current');
  expect(text(sections[0])).toContain('Today, 09:10');
  expect(text(sections[1])).toContain('Earlier');
  expect(text(sections[1])).not.toContain('Today, 09:10');
  expect(text(preview('SavesRecovery1386.dc.html?state=restore'))).toContain('Save conflict');
  expect(text(board('restore'))).toContain('Save conflict');
  expect(board('conflict').querySelector('a[href="PlayView.dc.html?save=cloud"]')?.textContent).toContain('Load');
  expect(board('copy').querySelector('a[href="PlayView.dc.html?save=local"]')?.textContent).toContain('Load copy');
});

it('keeps the selected copy visible through export confirmation', () => {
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
  const load = history.querySelector('.sr-row a');
  const target = new URL(load.getAttribute('href'), 'https://preview.test/project/SavesRecovery1386.dc.html');
  expect(target.pathname.split('/').pop()).toBe(layout === 'landscape' ? 'CellarPlayLandscape.dc.html' : 'ProdPlayGcDesktop.dc.html');
  expect(target.searchParams.get('save')).toBe('current');
  const play = preview(target.pathname.split('/').pop() + target.search);
  expect(play.querySelector('div').style.width).toBe(layout === 'landscape' ? '844px' : '1440px');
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
