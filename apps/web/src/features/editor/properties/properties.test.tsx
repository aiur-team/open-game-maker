import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ArenaPlacement, ControlDecl, EditorCategory, EditorField, Entity } from '@ogm/contracts/browser';

import { useCanvasView } from '../canvas-view';
import type { PanelChange } from '../panel-changes';
import Properties from '../slots/properties';
import { usePlacedThings } from '../tools/placed-things';
import { cleanUp, crates, creator, on, openTools, rings, settle, type OpenEditor } from '../tools/tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../components/asset-browser/use-allowlist', () => ({ useAllowlist: () => ({ data: undefined }) }));
vi.mock('../SlotBrowser', () => ({
  SlotBrowser: ({ onPick }: { onPick(items: [], value: unknown): void }) => (
    <button onClick={() => onPick([], { id: 'pack/slam', clip: 'Slam' })}>Use Slam</button>
  ),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/notify/slice', async (original) => ({ ...(await original<object>()), pushToast: toast }));

afterEach(() => {
  cleanUp();
  toast.mockClear();
});

const fields = [
  { id: 'level', label: 'Enemy level', kind: 'slider', min: 1, max: 5, default: 1 },
  { id: 'patrol', label: 'Patrol', kind: 'toggle', default: false },
  { id: 'attack', label: 'Attack', kind: 'asset', assetKind: 'animation' },
] as unknown as EditorField[];
const size: [number, number] = [0.5, 2];
const chip = (id: string, item: string) => ({
  ...{ id: `${id}s`, label: `${id}s`, kind: 'assets' as const, fields, size },
  items: [{ id: item, label: item }],
});
const categories: EditorCategory[] = [
  { id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena', subcategories: [chip('monster', 'brute')] },
  { id: 'stage', label: 'Stage', icon: 'bricks', canvas: 'level', subcategories: [chip('prop', 'crate')] },
];
const gizmos = { brute: ['rotateYaw'], crate: ['rotateYaw', 'elevate'] };
type Props = NonNullable<Parameters<typeof openTools>[0]>;
const open = (props: Props) =>
  openTools({ categories, properties: Properties, size: 'desktop', manifest: { gizmos } as never, ...props });
const stage = (props: Props = {}) => open({ at: 'stage', doc: crates({ one: [0.5, 0.5] }), ...props });
const arena = (props: Props = {}) => open({ placed: { one: [0.5, 0.5] }, ...props });
const select = (editor: OpenEditor, ...ids: string[]) => act(async () => editor.session().setSelection(ids));

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (name: string, value: string) => {
  const box = screen.getByLabelText(name);
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
};
const slide = (name: string, value: number) => {
  const slider = screen.getByRole('slider', { name });
  fireEvent.change(slider, { target: { value: String(value) } });
  fireEvent.blur(slider);
};
const saved = async (editor: OpenEditor, times: number) => {
  await waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(times));
  await settle();
};
const one = (editor: OpenEditor) => editor.session().doc.entities.one!.props;
const placement = (editor: OpenEditor, id = 'one') => editor.arena().layout.find((entry) => entry.id === id)!;
/** The rows of the open properties, from the top. */
const rows = () =>
  [...document.querySelectorAll('.ev .set > * .ogm-dev-control-label, .ev .set .axes, .ev .set .two button')].map(
    (row) => row.getAttribute('aria-label') ?? row.textContent,
  );
const VALUES = ['Position', 'Raise', 'Facing', 'Size', 'Enemy level', 'Patrol', 'Attack'];
const ROWS = [...VALUES, 'Copy', 'Lock', 'Delete'];

it('has the same rows in the same order in the arena and on a level', async () => {
  await select(await arena(), 'one');
  expect(rows()).toEqual(ROWS);
  cleanUp();
  await select(await stage(), 'one');
  expect(rows()).toEqual(ROWS);
});

it('has a size only where the chip declares one, and Done only beside the cards of a wide screen', async () => {
  const [monsters, stuff] = categories;
  const plain = { ...monsters!, subcategories: [{ ...chip('monster', 'brute'), size: undefined }] } as EditorCategory;
  const { choose, ...editor } = await arena({ categories: [plain, stuff!], size: 'portrait' });
  choose('Edit');
  await creator('touch').tap(editor as OpenEditor, ...on(0.5, 0.5));
  expect(rows()).toEqual([...ROWS.filter((row) => row !== 'Size'), 'Done']);
  press('Done');
  expect(screen.queryByLabelText('Position X')).toBeNull();
});

describe('a thing placed in the arena', () => {
  it('moves by typing and in steps, turns and grows', async () => {
    const editor = await arena();
    await select(editor, 'one');
    type('Position Y', '4.5');
    type('Position X', '');
    type('Position X', '5.0');
    press('X more');
    press('X more');
    press('Raise less');
    expect(placement(editor).position).toEqual([7, -1, 4.5]);
    press('E');
    slide('Size', 1.5);
    expect(placement(editor)).toMatchObject({ rotationY: 90, thing: { size: 1.5 } });
    slide('Size', 1);
    expect(placement(editor)).not.toHaveProperty('thing');
  });

  it('has no depth in a flat game', async () => {
    await select(await arena({ manifest: { gizmos, dimension: '2d' } as never }), 'one');
    expect(screen.getByLabelText('Position Y')).toBeVisible();
    expect(screen.queryByText('Raise')).toBeNull();
  });

  const withData = async (change: Partial<ArenaPlacement>) => {
    const editor = await arena();
    act(() => void editor.arena().edit((layout) => layout.map((entry) => ({ ...entry, ...change }))));
    await select(editor, 'one');
    return editor;
  };

  it('changes a field, and keeps what the game stored besides', async () => {
    const editor = await withData({ data: { level: 3, hp: 9 } });
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Enemy level' }).value).toBe('3');
    fireEvent.click(screen.getByRole('switch', { name: 'Patrol' }));
    expect(placement(editor).data).toEqual({ level: 3, hp: 9, patrol: true });
  });

  it('is changed once by a drag of a slider, with the value it is let go at', async () => {
    const editor = await withData({ data: { level: 3 } });
    const level = screen.getByRole<HTMLInputElement>('slider', { name: 'Enemy level' });
    fireEvent.pointerDown(level);
    fireEvent.change(level, { target: { value: '4' } });
    fireEvent.change(level, { target: { value: '5' } });
    expect(level.value).toBe('5');
    expect(placement(editor).data).toEqual({ level: 3 });
    fireEvent.pointerUp(level);
    expect(placement(editor).data).toEqual({ level: 5, patrol: false });
  });

  it('has the fields of its chip when it is an approved asset, which has no card of its own', async () => {
    await withData({ enemy: 'monsters', asset: 'pack/orc', data: { level: 3 } });
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Enemy level' }).value).toBe('3');
  });

  it('swaps its animation from the catalogue, and takes the swap away', async () => {
    const editor = await withData({ data: { attack: { id: 'pack/old', clip: 'Swing' } } });
    press('Attack: Swing');
    fireEvent.click(screen.getByText('Use Slam'));
    expect(placement(editor).data).toMatchObject({ attack: { id: 'pack/slam', clip: 'Slam' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Slam' }));
    expect(placement(editor).data).toStrictEqual({ level: 1, patrol: false });
  });

  it('is copied beside itself and deleted, and its properties close with it', async () => {
    const editor = await arena();
    await select(editor, 'one');
    press('Copy');
    await waitFor(() => expect(editor.arena().layout).toHaveLength(2));
    const [first, copy] = editor.arena().layout;
    expect(copy!.position).not.toEqual(first!.position);
    expect(editor.session().selection).toEqual([copy!.id]);
    press('Delete');
    expect(editor.arena().layout).toEqual([first]);
    expect(screen.queryByLabelText('Position X')).toBeNull();
  });

  it('waits while the arena cannot take a change', async () => {
    const editor = await arena();
    await select(editor, 'one');
    act(() => editor.play(true));
    act(() => editor.arena().play());
    if (screen.queryByLabelText('Position X')) expect(screen.getByLabelText('Position X')).toBeDisabled();
  });
});

it('has a wave where the game plays waves, numbered on the canvas from the second, as one step', async () => {
  const editor = await arena({
    placed: { one: [0.4, 0.5], two: [0.6, 0.5] },
    manifest: { gizmos, editor: { waves: true } } as never,
  });
  await select(editor, 'one');
  expect(rows()).toEqual([...VALUES.slice(0, 3), 'Wave', ...VALUES.slice(3), 'Copy', 'Lock', 'Delete']);
  press('Wave more');
  expect(placement(editor).wave).toBe(2);
  /* Over a spot the game refuses it is red, as its ring. */
  act(() => useCanvasView.setState({ refused: true }));
  expect(document.querySelector('.mark[data-wave]')).toHaveAttribute('data-refused');
  act(() => useCanvasView.setState({ refused: undefined }));
  await select(editor, 'two');
  expect(document.querySelector('.mark[data-wave]')).toHaveTextContent('2');
  await editor.press('Undo');
  expect(placement(editor)).not.toHaveProperty('wave');
  expect(document.querySelector('.mark[data-wave]')).toBeNull();
  /* No number past the last wave, and no step of Undo that does nothing. */
  await select(editor, 'one');
  type('Wave', '50');
  press('Wave more');
  expect(placement(editor).wave).toBe(20);
  await settle();
  await editor.press('Undo');
  expect(placement(editor)).not.toHaveProperty('wave');
});

it('gives a locked thing another wave, in a row that is not dim', async () => {
  const editor = await arena({ manifest: { gizmos, editor: { waves: true } } as never });
  await select(editor, 'one');
  press('Lock');
  expect(screen.getByRole('button', { name: 'X more' }).closest('[data-locked]')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Wave more' }).closest('[data-locked]')).toBeNull();
  press('Wave more');
  expect(placement(editor)).toMatchObject({ wave: 2, thing: { locked: true } });
});

describe('a thing in the design', () => {
  const health = {
    ...{ id: 'foe.health', label: 'Health', scope: 'instance', path: '/props/health', default: 5 },
    widget: { kind: 'slider', min: 1, max: 9 },
  } as unknown as ControlDecl;
  const world = { ...health, id: 'foe.world', label: 'World', scope: 'global' } as ControlDecl;

  it('moves, turns and grows, each as one step', async () => {
    const editor = await stage();
    await select(editor, 'one');
    press('X more');
    press('X more');
    await saved(editor, 2);
    expect(one(editor).pose).toEqual({ position: [7, 0, 10] });
    press('E');
    slide('Size', 1.5);
    await saved(editor, 4);
    expect(one(editor)).toEqual({ pose: { position: [7, 0, 10], rotationY: 90 }, thing: { size: 1.5 } });
    await editor.press('Undo');
    await saved(editor, 5);
    expect(one(editor)).toEqual({ pose: { position: [7, 0, 10], rotationY: 90 } });
  });

  it('saves the fields of its chip in the thing itself', async () => {
    const editor = await stage();
    await select(editor, 'one');
    slide('Enemy level', 4);
    await saved(editor, 1);
    expect(one(editor).data).toEqual({ level: 4, patrol: false });
    expect(editor.posted.mock.calls[0]![0]).toMatchObject({
      commands: [{ command: 'entity.transform', args: { entityId: 'one', data: { level: 4 } } }],
    });
    await editor.press('Undo');
    await editor.press('Redo');
    await saved(editor, 3);
    expect(one(editor).data).toEqual({ level: 4, patrol: false });
  });

  it('draws no place, facing or size its game does not let it change', async () => {
    await select(await stage({ doc: crates({ one: [0.5, 0.5] }, 'rock') }), 'one');
    expect(rows()).toEqual(['Copy', 'Lock', 'Delete']);
  });

  it('changes the settings of that thing, and no others', async () => {
    const onCommand = vi.fn();
    const manifest = { gizmos, controls: [world, health] } as never;
    await select(await stage({ manifest, onCommand }), 'one');
    expect(screen.queryByText('World')).toBeNull();
    slide('Health', 6);
    expect(onCommand).toHaveBeenLastCalledWith({ op: 'set', control: 'foe.health', targets: ['one'], value: 6 });
  });

  it('takes a changed setting back, for that thing or for all of its kind', async () => {
    const manifest = { gizmos, controls: [health] } as never;
    const defaults = crates({ one: [0.2, 0.5], two: [0.5, 0.5], three: [0.8, 0.5] });
    const doc = structuredClone(defaults);
    for (const id of ['one', 'two']) doc.entities[id]!.props['foe.health'] = 8;
    const onPanelRevert = vi.fn();
    const editor = await stage({ manifest, doc, defaults, onPanelRevert });
    const reset = () => {
      press('Reset Health');
      return onPanelRevert.mock.lastCall![0].flatMap(({ context }: PanelChange) => context.targets);
    };
    await select(editor, 'three');
    expect(screen.queryByRole('button', { name: 'Reset Health' })).toBeNull();
    press('All 3');
    expect(reset()).toEqual(['one', 'two']);
    await select(editor, 'one');
    expect(reset()).toEqual(['one']);
  });
});

it('moves what a card placed on a level by a drag, also where the game declares no handles for it', async () => {
  const editor = await stage({ manifest: { gizmos: {} } as never });
  await select(editor, 'one');
  expect(screen.queryByRole('button', { name: 'Rotate' })).toBeNull();
  await creator('mouse').drag(editor, on(0.5, 0.5), on(0.7, 0.7));
  await saved(editor, 1);
  expect(one(editor).pose).not.toEqual({ position: [5, 0, 10] });
});

it('copies two arena things as far from each other as they are, as one step', async () => {
  const CopyBoth = () => {
    const { copy } = usePlacedThings();
    return <button onClick={() => copy(['one', 'two'])}>Copy both</button>;
  };
  const editor = await arena({ placed: { one: [0.4, 0.5], two: [0.6, 0.5] }, properties: CopyBoth });
  await select(editor, 'one');
  press('Copy both');
  await waitFor(() => expect(editor.arena().layout).toHaveLength(4));
  const [a, b, c, d] = editor.arena().layout.map(({ position }) => position);
  const apart = (from: number[], to: number[]) => to.map((value, axis) => value - from[axis]!);
  expect(apart(c!, d!)).toEqual(apart(a!, b!));
  await editor.press('Undo');
  expect(editor.arena().layout.map(({ id }) => id)).toEqual(['one', 'two']);
});

describe('a copy on a level', () => {
  const others = (editor: OpenEditor): Entity[] =>
    Object.values(editor.session().doc.entities).filter(({ id }) => id !== 'one');

  it('takes the next spot when the game refuses the first', async () => {
    const editor = await stage();
    await select(editor, 'one');
    editor.game.validatePlacement.mockResolvedValueOnce({ ok: false, reason: 'no room' } as never);
    press('Copy');
    await saved(editor, 1);
    const [refused, taken] = editor.game.validatePlacement.mock.calls.map(([, pose]) => pose.position);
    expect(refused).not.toEqual(taken);
    expect(others(editor).map(({ props }) => props.pose)).toEqual([{ position: taken }]);
    expect(editor.session().selection).toEqual(others(editor).map(({ id }) => id));
  });

  it('does not stand in another thing, also when it is asked for twice at once', async () => {
    const editor = await stage();
    await select(editor, 'one');
    press('Copy');
    press('Copy');
    await saved(editor, 2);
    const spots = Object.values(editor.session().doc.entities).map(({ props }) => JSON.stringify(props.pose));
    expect(new Set(spots).size).toBe(3);
  });

  it('is not made where the game has no room, and says so', async () => {
    const editor = await stage();
    await select(editor, 'one');
    editor.game.validatePlacement.mockResolvedValue({ ok: false, reason: 'no room' } as never);
    press('Copy');
    await waitFor(() => expect(toast).toHaveBeenCalledWith('There is no room for a copy here.'));
    expect(editor.posted).not.toHaveBeenCalled();
  });
});

describe('a locked thing', () => {
  it('stays where it is and is not deleted, says so, and can be changed otherwise', async () => {
    const editor = await stage();
    const mouse = creator('mouse');
    await select(editor, 'one');
    press('Lock');
    await saved(editor, 1);
    expect(one(editor).thing).toEqual({ locked: true });
    for (const name of ['X more', 'Raise more', 'Delete']) expect(screen.getByRole('button', { name })).toBeDisabled();
    expect(screen.getByRole('slider', { name: 'Size' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'E' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Rotate' })).toBeNull();
    expect(document.querySelector('.selring[data-locked]')).not.toBeNull();
    await mouse.drag(editor, on(0.5, 0.5), on(0.7, 0.7));
    expect(toast).toHaveBeenLastCalledWith('crate is locked.');
    editor.choose('Trash');
    toast.mockClear();
    await mouse.tap(editor, ...on(0.5, 0.5));
    expect(toast).toHaveBeenLastCalledWith('crate is locked.');
    expect(editor.posted).toHaveBeenCalledTimes(1);
    slide('Enemy level', 2);
    await saved(editor, 2);
    press('Unlock');
    await saved(editor, 3);
    expect(one(editor)).not.toHaveProperty('thing');
  });

  it('says so under a finger, and a copy of it is free', async () => {
    const editor = await arena({ size: 'portrait' });
    act(() => void editor.arena().edit((layout) => layout.map((entry) => ({ ...entry, thing: { locked: true } }))));
    await select(editor, 'one');
    await creator('touch').drag(editor, on(0.5, 0.5), on(0.7, 0.7));
    expect(toast).toHaveBeenLastCalledWith('brute is locked.');
    expect(rings()).toBe(1);
    editor.choose('Edit');
    await creator('touch').tap(editor, ...on(0.5, 0.5));
    press('Copy');
    await waitFor(() => expect(editor.arena().layout).toHaveLength(2));
    expect(editor.arena().layout.map(({ thing }) => thing)).toEqual([{ locked: true }, undefined]);
    act(() => editor.arena().clear());
    expect(editor.arena().layout.map(({ id }) => id)).toEqual(['one']);
  });
});
