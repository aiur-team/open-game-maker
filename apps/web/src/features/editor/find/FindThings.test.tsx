import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useCanvasView } from '../canvas-view';
import { cleanUp, crates, creator, on, openTools, settle } from '../tools/tools.testing';

afterEach(cleanUp);

const list = () => screen.queryByRole('region', { name: 'Placed' });
const rows = () => Array.from(list()?.querySelectorAll('.ab-tname') ?? [], (name) => name.textContent);
const press = (name: string) => act(async () => within(list()!).getByRole('button', { name }).click());
const find = (words: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Find what is placed' }), { target: { value: words } });
const values = () => screen.queryByText(/ here$/);
const { tap } = creator('touch');

const PLACES = { a: [0.5, 0.25], b: [0.5, 0.9], c: [0.2, 0.3] } as const;
/** Three crates in a level, the last one with a name and a tag of the game. */
async function open(props: Parameters<typeof openTools>[0] = {}) {
  const doc = crates(PLACES);
  (doc.entities.c!.props as Record<string, unknown>).thing = { name: 'North gate', tags: ['red'] };
  const editor = await openTools({
    ...{ at: 'stage', doc },
    manifest: { editor: { tags: [{ id: 'red', label: 'Opens with the red key' }] } } as never,
    ...props,
  });
  editor.choose('Edit');
  await settle();
  return editor;
}

describe('the list of what is placed', () => {
  it('takes the place of the cards on a phone, and stands under them on a desktop', async () => {
    await open();
    const crumbs = () => screen.getByRole('navigation', { name: 'Breadcrumbs' }).textContent;
    expect(crumbs()).toBe('StagePlaced');
    expect(rows()).toEqual(['Crate']);
    expect(screen.queryByRole('group', { name: 'Subcategories' })).toBeNull();
    cleanUp();
    await open({ size: 'desktop' });
    expect(crumbs()).toBe('StageProps');
    expect(list()!.closest('.sect')).not.toBeNull();
    expect(screen.getByRole('group', { name: 'Subcategories' })).toBeVisible();
  });

  it('is not there with nothing placed, with another tool, or while a thing’s values are open', async () => {
    const empty = await openTools({ at: 'stage' });
    empty.choose('Edit');
    expect(screen.queryByRole('textbox', { name: 'Find what is placed' })).toBeNull();
    expect(screen.queryByText('Nothing found')).toBeNull();
    cleanUp();

    const editor = await open();
    await tap(editor, ...on(0.5, 0.25));
    expect(values()).toHaveTextContent('Crate here');
    expect(list()).toBeNull();
    cleanUp();

    const other = await open();
    other.choose('Select');
    expect(list()).toBeNull();
  });

  it('lists the arena’s things too', async () => {
    await open({ at: 'arena', placed: { x: [0.5, 0.25], y: [0.2, 0.2] } });
    expect(rows()).toEqual(['Brute']);
  });
});

describe('finding', () => {
  it('finds a thing by the words of its tag, which are not its id', async () => {
    await open();
    find('red key');
    expect(rows()).toEqual(['Crate', 'North gate']);
    expect(list()).toHaveTextContent('Opens with the red key');
    find('dragon');
    expect(list()).toBeNull();
    expect(screen.getByText('Nothing found')).toBeVisible();
  });

  it('finds one by its number, and selects that one', async () => {
    const editor = await open();
    find('crate 2');
    expect(rows()).toEqual(['Crate', 'Crate 2']);
    await press('Crate 2');
    expect(editor.session().selection).toEqual(['b']);
  });
});

describe('a press', () => {
  for (const size of ['portrait', 'desktop'] as const)
    it(`selects one thing, and the next opens its values (${size})`, async () => {
      const editor = await open({ size });
      await press('Show each Crate');
      expect(rows()).toEqual(['Crate', 'Crate 1', 'Crate 2', 'North gate']);
      await press('Crate 1');
      expect(editor.session().selection).toEqual(['a']);
      expect(values()).toBeNull();
      expect(within(list()!).getByRole('button', { name: 'Crate 1' })).toHaveAttribute('aria-current', 'true');
      await press('Crate 1');
      expect(values()).toHaveTextContent('Crate here');
    });

  it('on a kind selects all of it for one change', async () => {
    const editor = await open();
    await press('Select all: Crate, 3');
    expect(editor.session().selection).toEqual(['a', 'b', 'c']);
    expect(values()).toHaveTextContent('3 things here');
  });

  it('brings what is out of the free part of the canvas into view, and leaves the rest', async () => {
    await open();
    const boxes = { '.ctop': new DOMRect(0, 0, 400, 120), '.drawer': new DOMRect(0, 500, 400, 340) };
    for (const [bar, box] of Object.entries(boxes)) document.querySelector(bar)!.getBoundingClientRect = () => box;
    await press('Show each Crate');
    await press('Crate 1');
    expect(useCanvasView.getState()).toMatchObject({ x: 0, y: 0 });
    /* At 764 it is behind the panel. The picture's end comes to the middle of the stage at most. */
    await press('Crate 2');
    expect(useCanvasView.getState()).toMatchObject({ x: 0, y: -400 });
  });

  it('on Edit folds a phone’s tools, and the keys go on from their button', async () => {
    localStorage.clear();
    const editor = await openTools({ at: 'stage', doc: crates(PLACES) });
    editor.button('Edit').focus();
    editor.choose('Edit');
    expect(screen.getByRole('button', { name: 'Edit tool, show the tools' })).toHaveFocus();
  });
});
