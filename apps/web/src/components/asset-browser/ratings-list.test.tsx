import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AssetBrowserRatingsDialog } from '../glass/asset-browser/AssetBrowserRatings';
import { choices, openStep, packAssets, press, selectionBar, stubCatalogue } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 0 });
  stubCatalogue(packAssets('Knight', 'sprite', 3));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const slow = { timeout: 30_000 };
const list = () => screen.getByRole('dialog', { name: 'Ratings' });
const row = (name: string) => {
  const note = within(list()).getByRole('textbox', { name: `Note on ${name}` });
  return {
    note,
    up: () => within(list()).getByRole('button', { name: `Thumbs up on ${name}` }),
    down: () => within(list()).getByRole('button', { name: `Thumbs down on ${name}` }),
    remove: () => within(list()).getByRole('button', { name: `Remove ${name}` }),
  };
};
const names = () =>
  within(list())
    .getAllByRole('textbox')
    .map((note) => note.getAttribute('aria-label'));

async function rate(name: string, thumb: 'up' | 'down') {
  vi.setSystemTime(Date.now() + 1000);
  await press(`Select ${name}`);
  fireEvent.click(selectionBar().getByRole('button', { name: `Thumbs ${thumb} on the selection` }));
  fireEvent.click(selectionBar().getByRole('button', { name: 'Apply to the selection' }));
}

it('lists the newest rating first, to re-rate, annotate or remove', slow, async () => {
  openStep('visual', 'pixel', 'people');
  await rate('Knight 1', 'up');
  await rate('Knight 2', 'down');
  await press('Edit ratings, 1 thumbs up, 1 thumbs down');
  expect(names()).toEqual(['Note on Knight 2', 'Note on Knight 1']);

  const first = row('Knight 1');
  expect(first.up()).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(first.down());
  expect(first.down()).toHaveAttribute('aria-pressed', 'true');
  expect(choices()).toEqual({ 'Knight 1': 'avoid', 'Knight 2': 'avoid' });

  fireEvent.change(first.note, { target: { value: '  Too bright ' } });
  expect(choices()['Knight 1']).toBe('avoid');
  fireEvent.blur(first.note);
  expect(choices()['Knight 1']).toEqual(['avoid', 'Too bright']);

  first.remove().focus();
  fireEvent.click(first.remove());
  expect(choices()).toEqual({ 'Knight 2': 'avoid' });
  expect(row('Knight 2').remove()).toHaveFocus();
  fireEvent.click(row('Knight 2').remove());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(choices()).toEqual({});
});

it.each(['Enter', 'Escape'])('keeps a typed note on %s', slow, async (key) => {
  openStep('visual', 'pixel', 'people');
  await rate('Knight 1', 'up');
  await press(/^Edit ratings/);
  const { note } = row('Knight 1');
  fireEvent.change(note, { target: { value: 'Lead hero' } });
  fireEvent.keyDown(note, { key });
  expect(choices()).toEqual({ 'Knight 1': ['want', 'Lead hero'] });
});

it('keeps a note that is still being typed when another row is removed', slow, async () => {
  openStep('visual', 'pixel', 'people');
  await rate('Knight 1', 'up');
  await rate('Knight 2', 'up');
  await press(/^Edit ratings/);
  const { note } = row('Knight 1');
  note.focus();
  fireEvent.change(note, { target: { value: 'Lead hero' } });
  // A tap on a phone does not take the focus from the note first.
  fireEvent.click(row('Knight 2').remove());
  expect(choices()).toEqual({ 'Knight 1': ['want', 'Lead hero'] });
});

it('holds a row whose thumb was taken back until the list closes, so it can get the other one', slow, async () => {
  openStep('visual', 'pixel', 'people');
  await rate('Knight 1', 'up');
  await press(/^Edit ratings/);
  fireEvent.click(row('Knight 1').up());
  expect(choices()).toEqual({});
  fireEvent.click(row('Knight 1').down());
  expect(choices()).toEqual({ 'Knight 1': 'avoid' });
  fireEvent.click(row('Knight 1').down());
  await press('Close ratings');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('button', { name: /^Edit ratings/ })).toBeNull();
});

it('reaches an asset that has only a note', slow, async () => {
  openStep('visual', 'pixel', 'people');
  await press('Review Knight 3');
  const review = within(screen.getByRole('dialog', { name: 'Knight 3' }));
  fireEvent.change(review.getByRole('textbox', { name: 'Note' }), { target: { value: 'For the bridge' } });
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await press('Edit ratings, 0 thumbs up, 0 thumbs down, 1 note');
  expect(row('Knight 3').note).toHaveValue('For the bridge');
});

it('keeps its place, on screen, when the button that opened it goes away', () => {
  const totals = document.body.appendChild(document.createElement('button'));
  totals.getBoundingClientRect = () => new DOMRect(40, 600, 120, 44);
  const entries = [{ item: { id: 'knight', name: 'Knight' }, vote: 'want' as const }];
  const ratings = { entries, onChange: vi.fn(), onRemove: vi.fn() };
  render(<AssetBrowserRatingsDialog ratings={ratings} anchor={totals} onClose={vi.fn()} />);
  expect(list().style.left).toBe('40px');
  const { cssText } = list().style;
  totals.remove();
  totals.getBoundingClientRect = () => new DOMRect();
  fireEvent(window, new Event('resize'));
  expect(list().style.cssText).toBe(cssText);
  // A phone on its side has less room below.
  vi.stubGlobal('innerHeight', 390);
  fireEvent(window, new Event('resize'));
  const { top, maxHeight } = list().style;
  for (const size of [top, maxHeight]) expect(Number.parseFloat(size)).toBeLessThan(390);
});
