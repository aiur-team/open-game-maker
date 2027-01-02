import { act, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createIntent } from '../transactions';
import {
  cleanUp,
  crates,
  creator,
  on,
  openTools,
  pointer,
  properties,
  rings,
  settle,
  TRASH,
  type OpenEditor,
} from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

const gizmos = { crate: ['translate', 'rotateYaw'], lamp: ['translate'], rock: ['translate'] };
const manifest = { gizmos } as never;
const level = (props: Parameters<typeof openTools>[0] = {}) =>
  openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25], two: [0.5, 0.25] }), manifest, ...props });
const poses = (editor: OpenEditor) =>
  Object.fromEntries(Object.values(editor.session().doc.entities).map(({ id, props }) => [id, props.pose]));
const saved = async (editor: OpenEditor, times: number) => {
  await vi.waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(times));
  await settle();
};

it('shows a move in the game while it goes on, and saves it once', async () => {
  const editor = await level();
  const finger = pointer(editor.surface());
  act(() => editor.session().setSelection(['one', 'two']));
  finger.down(...on(0.25, 0.25));
  finger.move(140, 214);
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalled());
  /* From 2.5 by 1, on a grid of 1. */
  expect(document.querySelector<HTMLElement>('.ent')!.style.left).toBe('calc(40% - 45px)');
  expect(editor.posted).not.toHaveBeenCalled();
  finger.move(180, 414);
  finger.up(180, 414);
  await saved(editor, 1);
  /* The other keeps its distance. */
  expect(poses(editor)).toEqual({ one: { position: [5, 0, 10] }, two: { position: [7.5, 0, 10] } });
  await editor.press('Undo');
  await saved(editor, 2);
  expect(poses(editor)).toEqual({ one: { position: [2.5, 0, 5] }, two: { position: [5, 0, 5] } });
});

it('puts the game back when a move is given up', async () => {
  const editor = await level();
  act(() => editor.session().setSelection(['one']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.25, 0.25));
  finger.move(180, 414);
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalled());
  finger.cancel();
  expect(editor.game.applyDesign).toHaveBeenLastCalledWith(1, editor.session().doc, [], expect.any(Function));
  await settle();
  expect(editor.posted).not.toHaveBeenCalled();
});

it('deletes a selection as one transaction', async () => {
  const editor = await level();
  act(() => editor.session().setSelection(['one', 'two']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.25, 0.25));
  finger.move(TRASH.x, TRASH.y);
  finger.up(TRASH.x, TRASH.y);
  await saved(editor, 1);
  expect(poses(editor)).toEqual({});
  expect(editor.session().selection).toEqual([]);
  await editor.press('Undo');
  await saved(editor, 2);
  expect(Object.keys(poses(editor))).toEqual(['two', 'one']);
});

it('deletes a tapped thing and turns one by keyboard', async () => {
  const editor = await level();
  act(() => editor.session().setSelection(['one']));
  const handle = editor.button('Rotate');
  fireEvent.click(handle, { detail: 0 });
  fireEvent.keyDown(handle, { key: 'ArrowLeft' });
  fireEvent.click(handle, { detail: 0 });
  await saved(editor, 1);
  expect(poses(editor).one).toEqual({ position: [2.5, 0, 5], rotationY: 15 });
  editor.choose('Trash');
  const finger = pointer(editor.surface());
  finger.down(...on(0.5, 0.25));
  finger.up(...on(0.5, 0.25));
  await saved(editor, 2);
  expect(Object.keys(poses(editor))).toEqual(['one']);
});

it('calls a thing by its card, in the properties and in the saved steps', async () => {
  const { drag, tap } = creator('mouse');
  const editor = await level({ size: 'desktop' });
  const steps = () => editor.posted.mock.calls.map(([body]) => (body as { label?: string }).label);
  await tap(editor, ...on(0.25, 0.25));
  expect(properties()).toBe('Crate here');
  await drag(editor, on(0.25, 0.25), on(0.25, 0.5));
  await saved(editor, 1);
  const handle = editor.button('Rotate');
  fireEvent.click(handle, { detail: 0 });
  fireEvent.keyDown(handle, { key: 'ArrowLeft' });
  fireEvent.click(handle, { detail: 0 });
  await saved(editor, 2);
  editor.choose('Trash');
  await tap(editor, ...on(0.25, 0.5));
  await saved(editor, 3);
  expect(steps()).toEqual(['Moved Crate', 'Turned Crate', 'Removed Crate']);
});

it('knows today’s palette too, and has the id of anything else', async () => {
  const palette = { items: [{ prefab: 'lamp', label: 'Lamp' }] };
  const lamp = crates({ one: [0.25, 0.25] }, 'lamp');
  const rock = crates({ two: [0.5, 0.25] }, 'rock');
  const editor = await level({
    size: 'desktop',
    doc: { ...lamp, entities: { ...lamp.entities, ...rock.entities } },
    manifest: { gizmos, palette } as never,
  });
  act(() => editor.session().setSelection(['one']));
  expect(properties()).toBe('Lamp here');
  act(() => editor.session().setSelection(['two']));
  expect(properties()).toBe('rock here');
});

it('goes on from where a thing is while its last moves still wait to be saved', async () => {
  const { drag } = creator('mouse');
  const editor = await level({ doc: crates({ one: [0.2, 0.25] }) });
  const box = () => document.querySelector<HTMLElement>('.ent')!.style;
  let answer!: () => void;
  editor.posted.mockImplementationOnce(({ baseRev }) => {
    return new Promise((resolve) => (answer = () => resolve({ ok: true, rev: baseRev + 1 })));
  });
  await drag(editor, on(0.2, 0.25), on(0.5, 0.25));
  await vi.waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(1));
  await drag(editor, on(0.5, 0.25), on(0.5, 0.5));
  await vi.waitFor(() => expect(box().top).toMatch(/^calc\(0\.5 \*/u));
  await drag(editor, on(0.5, 0.5), on(0.8, 0.5));
  await vi.waitFor(() => expect(box().left).toMatch(/^calc\(80%/u));
  expect(box().top).toMatch(/^calc\(0\.5 \*/u);
  act(answer);
  await saved(editor, 3);
  expect(poses(editor)).toEqual({ one: { position: [8, 0, 10] } });
});

it('goes on with a move the game could not be shown, and saves it', async () => {
  const editor = await level({ doc: crates({ one: [0.2, 0.25] }) });
  editor.game.applyDesign.mockImplementationOnce(() => {
    throw new Error('Design update was not sent');
  });
  act(() => editor.session().setSelection(['one']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.2, 0.25));
  finger.move(...on(0.2, 0.4));
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalledTimes(1));
  finger.move(...on(0.2, 0.5));
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalledTimes(2));
  finger.up(...on(0.2, 0.5));
  await saved(editor, 1);
  expect(poses(editor)).toEqual({ one: { position: [2, 0, 10] } });
});

it('drags on over spots the game refuses, and takes back a drop on one', async () => {
  const editor = await level({ doc: crates({ one: [0.2, 0.25] }) });
  const show = editor.game.applyDesign.getMockImplementation()!;
  let kept = editor.session().doc;
  let stopped = false;
  /* The game has no room below the middle, and stops where nobody hears of it. */
  editor.game.applyDesign.mockImplementation((rev, next, patches, refused) => {
    const { position } = next.entities.one!.props.pose as { position: number[] };
    if (position[2]! > 10) return refused ? refused('There is no room', kept) : void (stopped = true);
    kept = next;
    show(rev, next, patches);
  });
  act(() => editor.session().setSelection(['one']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.2, 0.25));
  finger.move(...on(0.2, 0.75));
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalledTimes(1));
  finger.move(...on(0.4, 0.5));
  finger.up(...on(0.4, 0.5));
  await saved(editor, 1);
  expect(poses(editor)).toEqual({ one: { position: [4, 0, 10] } });

  finger.down(...on(0.4, 0.5));
  finger.move(...on(0.4, 0.75));
  finger.up(...on(0.4, 0.75));
  await saved(editor, 3);
  expect(poses(editor)).toEqual({ one: { position: [4, 0, 10] } });
  expect(editor.session()).toMatchObject({ error: 'There is no room', canUndo: true, canRedo: false });
  expect(stopped).toBe(false);
});

it('leaves the level alone while a test chip has the arena open', async () => {
  const { tap } = creator('mouse');
  const editor = await level({ doc: crates({ one: [0.25, 0.25] }) });
  await editor.press('Bosses');
  act(() => editor.arena().select({ id: 'boss', label: 'Boss' }));
  await tap(editor, 200, 444);
  act(() => editor.arena().disarm());
  await tap(editor, ...on(0.5, 0.5));
  expect(rings()).toBe(1);
  editor.choose('Trash');
  await tap(editor, ...on(0.25, 0.25));
  await tap(editor, ...on(0.5, 0.5));
  expect(editor.arena().layout).toEqual([]);
  expect(Object.keys(poses(editor))).toEqual(['one']);
});

/** Only a refusal that nobody takes ends the game. */
it('goes on with a move when the game refuses a place on the way, and when it refuses the one it goes back to', async () => {
  const editor = await level();
  const ended = vi.fn();
  editor.game.applyDesign.mockImplementation((_rev, next, _patches, refused) => (refused ?? ended)('A rock', next));
  act(() => editor.session().setSelection(['one']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.25, 0.25));
  finger.move(140, 214);
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalled());
  finger.cancel();
  await settle();
  finger.down(...on(0.25, 0.25));
  finger.move(180, 414);
  finger.up(180, 414);
  await saved(editor, 1);
  expect(poses(editor).one).toEqual({ position: [5, 0, 10] });
  expect(ended).not.toHaveBeenCalled();
});

it('takes a move back when editing ends while it is in hand', async () => {
  const editor = await level();
  const { doc } = editor.session();
  act(() => editor.session().setSelection(['one']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.25, 0.25));
  finger.move(140, 214);
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalled());
  await act(() => editor.session().loseLease('creator'));
  finger.up(180, 414);
  await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenLastCalledWith(1, doc, [], expect.any(Function)));
  expect(editor.posted).not.toHaveBeenCalled();
});

it('goes on with a move while a picked asset turns out to be gone, without that asset', async () => {
  const editor = await level();
  let answer!: (result: never) => void;
  editor.posted.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const song = { op: 'set', control: 'floor.music', targets: 'global', value: { id: 'gone' } } as const;
  const { doc, setSelection, submit } = editor.session();
  act(() => void submit(createIntent(doc, [song], 'Change music')));
  act(() => setSelection(['one']));
  const finger = pointer(editor.surface());
  finger.down(...on(0.25, 0.25));
  finger.move(140, 214);
  await vi.waitFor(() =>
    expect(editor.game.applyDesign.mock.lastCall?.[1].globals).toEqual({ 'floor.music': song.value }),
  );
  await act(async () => answer({ ok: false, kind: 'asset-unavailable', message: 'Nothing was changed.' } as never));
  finger.move(180, 414);
  finger.up(180, 414);
  await saved(editor, 2);
  expect(poses(editor).one).toEqual({ position: [5, 0, 10] });
  expect(editor.session()).toMatchObject({ doc: { globals: {} }, saved: 'saved', readOnly: false });
});
