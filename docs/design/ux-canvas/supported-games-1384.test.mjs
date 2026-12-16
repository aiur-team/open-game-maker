// @vitest-environment jsdom
import { expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

function choose(root, label) {
  const button = [...root.querySelectorAll('[aria-label="Preview state"] button')].find(
    (element) => element.textContent.trim() === label,
  );
  expect(button).toBeDefined();
  button.click();
}

it('starts with the real empty catalog and keeps installed games separate', () => {
  const root = preview('SupportedGames1384.dc.html');
  expect(root.querySelector('main')?.textContent).toContain('No supported games yet');
  expect(root.querySelector('main')?.textContent).toContain('Your Games list');
  expect(root.querySelector('main')?.textContent).not.toContain('Example game');
});

it('labels sample catalog entries and shows release information without claiming a web import exists', () => {
  const root = preview('SupportedGames1384.dc.html');
  choose(root, 'Populated');
  expect(root.querySelector('main')?.textContent).toContain('Example data');
  root.querySelector('button[aria-label="View Example game"]')?.click();
  const detail = root.querySelector('main')?.textContent;
  expect(detail).toContain('Example game');
  expect(detail).toContain('Example data');
  expect(detail).toContain('Compatibility');
  expect(detail).toContain('Limitations');
  expect(detail).toContain('Source and licence');
  expect(detail).toContain('Verification');
  expect(detail).toContain('operator');
  expect(root.querySelector('button[aria-label="Back to supported games"]')).not.toBeNull();
  root.querySelector('button[aria-label="Back to supported games"]').click();
  expect(root.querySelector('main')?.textContent).toContain('Example data');
  root.querySelector('button[aria-label="View Another example"]').click();
  expect(root.querySelector('main h2')?.textContent).toBe('Another example');
  expect(root.querySelector('.detail-head .game-icon.alt svg path[d="M8 8h8v8H8z"]')).not.toBeNull();
});

it('filters sample titles and retains the query when returning from details', () => {
  const root = preview('SupportedGames1384.dc.html');
  choose(root, 'Populated');
  let search = root.querySelector('input[aria-label="Search supported games"]');
  search.value = 'another';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  expect(root.querySelector('button[aria-label="View Example game"]')).toBeNull();
  root.querySelector('button[aria-label="View Another example"]').click();
  root.querySelector('button[aria-label="Back to supported games"]').click();
  search = root.querySelector('input[aria-label="Search supported games"]');
  expect(search.value).toBe('another');
  search.value = 'moon';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  expect(root.querySelector('main')?.textContent).toContain('No games match “moon”');
});

it('waits for text composition to finish before filtering', () => {
  const root = preview('SupportedGames1384.dc.html');
  choose(root, 'Populated');
  const search = root.querySelector('input[aria-label="Search supported games"]');
  search.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  search.value = 'に';
  search.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'に', isComposing: true }));
  expect(root.querySelector('input[aria-label="Search supported games"]')).toBe(search);
  search.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'に' }));
  expect(root.querySelector('main')?.textContent).toContain('No games match “に”');
});

it('keeps keyboard focus within the game being inspected', () => {
  const root = preview('SupportedGames1384.dc.html', {}, document);
  choose(root, 'Populated');
  const open = root.querySelector('button[aria-label="View Another example"]');
  open.focus();
  open.click();
  const back = root.querySelector('button[aria-label="Back to supported games"]');
  expect(document.activeElement).toBe(back);
  back.click();
  expect(document.activeElement).toBe(root.querySelector('button[aria-label="View Another example"]'));
});

it('changes the example release and preserves it across preview sizes', () => {
  const root = preview('SupportedGames1384.dc.html');
  choose(root, 'Detail');
  const release = root.querySelector('select[aria-label="Supported release"]');
  release.value = '0.9.0';
  release.dispatchEvent(new Event('change', { bubbles: true }));
  expect(root.querySelector('main')?.textContent).toContain('Example shim 0.9.0');
  expect(root.querySelector('main')?.textContent).toContain('Example evidence 0.9.0');
  for (const size of ['Landscape', 'Desktop', 'Phone']) {
    [...root.querySelectorAll('[aria-label="Preview size"] button')]
      .find((button) => button.textContent.trim() === size)
      .click();
    expect(root.querySelector('.sg-screen').dataset.layout).toBe(size.toLowerCase());
    expect(root.querySelector('select[aria-label="Supported release"]').value).toBe('0.9.0');
  }
});

it('covers loading, no results and a recoverable error', () => {
  const root = preview('SupportedGames1384.dc.html');
  choose(root, 'Loading');
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Loading supported games');
  choose(root, 'No results');
  expect(root.querySelector('main')?.textContent).toContain('No games match');
  root.querySelector('button[aria-label="Clear search"]')?.click();
  expect(root.querySelector('main')?.textContent).toContain('Example game');
  choose(root, 'Error');
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('Could not load supported games');
  expect(root.querySelector('a[href="BugReport.dc.html"]')?.textContent).toContain('Report a problem');
  root.querySelector('button[aria-label="Try loading supported games again"]')?.click();
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Loading supported games');
});
