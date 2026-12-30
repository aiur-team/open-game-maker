import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCategory, Entity } from '@ogm/contracts/browser';

import { controlContext } from '../control-context';
import Properties from '../slots/properties';
import { cleanUp, crates, creator, on, openTools, rings, settle, type OpenEditor } from '../tools/tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../components/asset-browser/use-allowlist', () => ({ useAllowlist: () => ({ data: undefined }) }));

afterEach(cleanUp);

const chip = (id: string, item: string, label: string) => ({
  ...{ id: `${id}s`, label: `${id}s`, kind: 'assets' as const },
  items: [{ id: item, label }],
});
const categories: EditorCategory[] = [
  {
    ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena' },
    subcategories: [chip('monster', 'brute', 'Brute')],
  },
  { id: 'stage', label: 'Stage', icon: 'bricks', canvas: 'level', subcategories: [chip('prop', 'crate', 'Chest')] },
];
const editor = {
  tags: [
    { id: 'has-key', label: 'Has the key' },
    { id: 'gate', label: 'Opens at night', items: ['gate'] },
  ],
};
type Props = NonNullable<Parameters<typeof openTools>[0]>;
const open = (props: Props) =>
  openTools({ categories, properties: Properties, size: 'desktop', manifest: { editor } as never, ...props });
const SPOTS: Record<string, [number, number]> = { one: [0.2, 0.2], two: [0.5, 0.5], three: [0.8, 0.8] };
const stage = (props: Props = {}) => open({ at: 'stage', doc: crates(SPOTS), ...props });
const arena = (props: Props = {}) => open({ placed: SPOTS, ...props });
const select = (editor: OpenEditor, ...ids: string[]) => act(async () => editor.session().setSelection(ids));
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const named = () => screen.queryByRole('button', { name: /^Name: / });
const title = () => named()?.textContent;
const things = (editor: OpenEditor) =>
  Object.fromEntries(Object.values(editor.session().doc.entities).map(({ id, props }) => [id, props.thing]));
const saved = async (editor: OpenEditor, times: number) => {
  await waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(times));
  await settle();
};
const rename = (name: string) => {
  fireEvent.click(named()!);
  const field = screen.getByRole('textbox', { name: 'Name' });
  fireEvent.change(field, { target: { value: name } });
  fireEvent.submit(field.closest('form')!);
};
const tag = (name: string) => {
  press('New tag');
  const field = screen.getByRole('textbox', { name: 'New tag' });
  fireEvent.change(field, { target: { value: name } });
  fireEvent.submit(field.closest('form')!);
};
const tags = () =>
  within(screen.getByRole('group', { name: 'Tags' }))
    .getAllByRole('button')
    .map((chip) => (chip.getAttribute('aria-pressed') === 'true' ? `[${chip.textContent}]` : chip.textContent));

describe('a name', () => {
  it('is a number until one is given, and the others keep theirs', async () => {
    const level = await stage();
    for (const [id, name] of [...Object.keys(SPOTS).entries()].map(([at, id]) => [id, `Chest ${at + 1}`])) {
      await select(level, id!);
      expect(title()).toBe(name);
    }
    await select(level, 'two');
    rename('  Gatekeeper <b>x</b> ');
    await saved(level, 1);
    expect(things(level)).toEqual({ one: undefined, two: { name: 'Gatekeeper <b>x</b>' }, three: undefined });
    expect(title()).toBe('Gatekeeper <b>x</b>');
    expect(named()).toHaveFocus();
    await select(level, 'three');
    expect(title()).toBe('Chest 3');
    await level.press('Undo');
    await select(level, 'two');
    expect(title()).toBe('Chest 2');
  });

  it('leaves no trace once it is cleared, and its own number is not saved as one', async () => {
    const level = await stage();
    await select(level, 'two');
    rename('Chest 2');
    await settle();
    expect(level.posted).not.toHaveBeenCalled();
    rename('Mimic');
    await saved(level, 1);
    rename('');
    await saved(level, 2);
    expect(level.session().doc.entities.two!.props).not.toHaveProperty('thing');
    expect(title()).toBe('Chest 2');
  });

  it('stays as it was after Escape, and belongs to the thing it was begun for', async () => {
    const level = await stage();
    await select(level, 'two');
    press('Name: Chest 2');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
    expect(title()).toBe('Chest 2');
    press('Name: Chest 2');
    await select(level, 'three');
    expect(title()).toBe('Chest 3');
    expect(level.posted).not.toHaveBeenCalled();
  });

  it('is over the rows of a phone too, in the arena', async () => {
    const { choose, ...fight } = await arena({ size: 'portrait' });
    choose('Edit');
    await creator('touch').tap(fight as OpenEditor, ...on(0.5, 0.5));
    /* The end of the path, as V2PlaceEdit draws it, and a step up from there to the cards. */
    const path = () => within(screen.getByRole('navigation', { name: 'Breadcrumbs' }));
    expect(
      path()
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
    ).toEqual(['Arena', title()]);
    expect(named()).toHaveAttribute('aria-current', 'page');
    rename('Boss');
    expect(fight.arena().layout.map(({ thing }) => thing)).toEqual([undefined, { name: 'Boss' }, undefined]);
    expect(title()).toBe('Boss');
    fireEvent.click(path().getByRole('button', { name: 'Arena' }));
    expect(title()).toBeUndefined();
  });
});

describe('tags', () => {
  it('are the game’s own that fit the kind, then the creator’s, which every thing offers', async () => {
    const level = await stage();
    await select(level, 'one');
    expect(tags()).toEqual(['Has the key', '']);
    press('Has the key');
    await saved(level, 1);
    tag(' Loot ');
    await saved(level, 2);
    expect(things(level).one).toEqual({ tags: ['has-key', 'Loot'] });
    expect(tags()).toEqual(['[Has the key]', '[Loot]', '']);
    await select(level, 'two');
    expect(tags()).toEqual(['Has the key', 'Loot', '']);
    /* The same word is the same tag. */
    tag('has the KEY');
    await saved(level, 3);
    expect(things(level).two).toEqual({ tags: ['has-key'] });
    press('Has the key');
    await saved(level, 4);
    expect(level.session().doc.entities.two!.props).not.toHaveProperty('thing');
  });

  it('go to every one of the kind, which keep their own', async () => {
    const fight = await arena();
    await select(fight, 'one');
    tag('First');
    await select(fight, 'two');
    press('All 3');
    press('Has the key');
    expect(fight.arena().layout.map(({ thing }) => thing?.tags)).toEqual([
      ['First', 'has-key'],
      ['has-key'],
      ['has-key'],
    ]);
  });

  it('choose the things a setting of the game is for', () => {
    const entity = (id: string, props: Record<string, unknown>) => ({ id, prefab: 'crate', props }) as Entity;
    const one = entity('one', { thing: { tags: ['has-key'] } });
    const doc = { ...crates({}), entities: { one, two: entity('two', {}) } };
    const scope = { selector: { tag: 'has-key' } };
    const control = { id: 'glow', label: 'Glow', scope, path: '/glow', default: 1, widget: { kind: 'slider' } };
    expect(controlContext(control as never, doc as never, one)?.targets).toEqual(['one']);
  });
});

describe('a group', () => {
  const grouped = async (editor: OpenEditor) => {
    await select(editor, 'one', 'two');
    press('Group');
    await settle();
    await select(editor);
  };
  const selection = (editor: OpenEditor) => [...editor.session().selection].sort();

  it('is taken by a tap, and the next tap takes the one thing', async () => {
    const level = await stage();
    const mouse = creator('mouse');
    await grouped(level);
    expect(level.posted).toHaveBeenCalledOnce();
    const { one, two, three } = things(level) as Record<string, { group?: string } | undefined>;
    expect(one?.group).toBeTruthy();
    expect(two).toEqual(one);
    expect(three).toBeUndefined();
    await mouse.tap(level, ...on(0.2, 0.2));
    expect(selection(level)).toEqual(['one', 'two']);
    expect(rings()).toBe(2);
    await mouse.tap(level, ...on(0.2, 0.2));
    expect(selection(level)).toEqual(['one']);
    expect(title()).toBe('Chest 1');
    await mouse.tap(level, ...on(0.5, 0.5));
    expect(selection(level)).toEqual(['two']);
    await mouse.tap(level, ...on(0.8, 0.8));
    await mouse.tap(level, ...on(0.5, 0.5));
    expect(selection(level)).toEqual(['one', 'two']);
    press('Ungroup');
    await saved(level, 2);
    expect(things(level)).toEqual({ one: undefined, two: undefined, three: undefined });
  });

  it('moves as one when one of it is dragged', async () => {
    const fight = await arena();
    await grouped(fight);
    const spots = () => fight.arena().layout.map(({ position }) => position);
    const before = spots();
    await creator('mouse').drag(fight, on(0.2, 0.2), on(0.3, 0.3));
    const by = spots().map((spot, index) =>
      spot.map((value, axis) => Number((value - before[index]![axis]!).toFixed(3))),
    );
    expect(by[0]).not.toEqual([0, 0, 0]);
    expect(by[1]).toEqual(by[0]);
    expect(by[2]).toEqual([0, 0, 0]);
  });

  it('has copies that are a group of their own, and a copy of one is in none', async () => {
    for (const start of [stage, arena]) {
      const level = await start();
      const groups = () =>
        start === stage
          ? Object.values(things(level)).map((thing) => (thing as { group?: string } | undefined)?.group)
          : level.arena().layout.map(({ thing }) => thing?.group);
      await grouped(level);
      const [group] = groups();
      await select(level, 'one', 'two');
      press('Copy');
      await waitFor(() => expect(groups()).toHaveLength(5));
      await settle();
      const [, , , a, b] = groups();
      expect(a).toBeTruthy();
      expect(a).not.toBe(group);
      expect(b).toBe(a);
      await select(level, 'one');
      press('Copy');
      await waitFor(() => expect(groups()).toHaveLength(6));
      expect(groups()[5]).toBeUndefined();
      cleanup();
    }
  });
});
