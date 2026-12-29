import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { withThing, type ControlDecl, type EditorCategory, type EditorField } from '@ogm/contracts/browser';

import Properties from '../slots/properties';
import { cleanUp, crates, openTools, settle, type OpenEditor } from '../tools/tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../components/asset-browser/use-allowlist', () => ({ useAllowlist: () => ({ data: undefined }) }));

afterEach(cleanUp);

const fields = [
  { id: 'level', label: 'Enemy level', kind: 'slider', min: 1, max: 5, default: 1 },
  { id: 'patrol', label: 'Patrol', kind: 'toggle', default: false },
] as unknown as EditorField[];
const chip = (item: string) => ({
  ...{ id: `${item}s`, label: `${item}s`, kind: 'assets' as const, fields, size: [0.5, 2] as [number, number] },
  items: [{ id: item, label: item }],
});
const categories: EditorCategory[] = [
  { id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena', subcategories: [chip('brute')] },
  { id: 'stage', label: 'Stage', icon: 'bricks', canvas: 'level', subcategories: [chip('crate')] },
];
const gizmos = { brute: ['rotateYaw'], crate: ['rotateYaw'] };
const health = {
  ...{ id: 'foe.health', label: 'Health', scope: 'instance', path: '/props/health', default: 5 },
  widget: { kind: 'slider', min: 1, max: 9 },
} as unknown as ControlDecl;
const spots = { one: [0.2, 0.2], two: [0.5, 0.2], three: [0.8, 0.2] } as const;
type Props = NonNullable<Parameters<typeof openTools>[0]>;
const open = (props: Props) =>
  openTools({ categories, properties: Properties, size: 'desktop', manifest: { gizmos } as never, ...props });
const select = (editor: OpenEditor, ...ids: string[]) => act(async () => editor.session().setSelection(ids));
const who = () => screen.queryByRole('group', { name: 'Change' });
const choose = (name: string) => fireEvent.click(within(who()!).getByRole('button', { name }));
const slide = (name: string, value: number) => {
  const slider = screen.getByRole('slider', { name });
  fireEvent.change(slider, { target: { value: String(value) } });
  fireEvent.blur(slider);
};

it('gives all of a kind one value, keeps where each is and its other values, and takes it back as one step', async () => {
  const editor = await open({ placed: spots });
  const layout = () => editor.arena().layout;
  act(
    () =>
      void editor
        .arena()
        .edit((now) => [
          ...now.map((entry) => (entry.id === 'two' ? { ...entry, data: { patrol: true } } : entry)),
          { id: 'other', enemy: 'scout', position: [5, 0, 5] },
        ]),
  );
  const before = layout();
  await select(editor, 'one');
  choose('All 3');
  expect(screen.queryByRole('group', { name: 'Position' })).toBeNull();
  for (const name of ['Facing']) expect(screen.queryByRole('slider', { name })).toBeNull();
  for (const name of ['Copy', 'Lock', 'Delete']) expect(screen.queryByRole('button', { name })).toBeNull();
  slide('Size', 1.5);
  expect(layout().map(({ thing }) => thing?.size)).toEqual([1.5, 1.5, 1.5, undefined]);
  expect(layout().map(({ position }) => position)).toEqual(before.map(({ position }) => position));
  slide('Enemy level', 4);
  expect(layout().map(({ data }) => data)).toEqual([
    { level: 4, patrol: false },
    { level: 4, patrol: true },
    { level: 4, patrol: false },
    undefined,
  ]);
  await editor.press('Undo');
  await editor.press('Undo');
  expect(layout()).toEqual(before);
});

it('changes one at first, and again once another thing is selected', async () => {
  const editor = await open({ placed: spots });
  await select(editor, 'one');
  slide('Size', 2);
  expect(editor.arena().layout.map(({ thing }) => thing?.size)).toEqual([2, undefined, undefined]);
  choose('All 3');
  await select(editor, 'two');
  expect(within(who()!).getByRole('button', { name: 'This one' })).toHaveAttribute('aria-pressed', 'true');
  await select(editor, 'one');
  expect(within(who()!).getByRole('button', { name: 'This one' })).toHaveAttribute('aria-pressed', 'true');
});

it('gives all the value that one of them has already, but not the size of a locked one', async () => {
  const editor = await open({ placed: spots });
  act(
    () =>
      void editor
        .arena()
        .edit(([one, two, three]) => [withThing(one!, { size: 2 }), withThing(two!, { locked: true }), three!]),
  );
  await select(editor, 'one');
  choose('All 3');
  slide('Size', 1.95);
  slide('Size', 2);
  expect(editor.arena().layout.map(({ thing }) => thing?.size)).toEqual([2, undefined, 2]);
});

it.each([
  ['This one', 'All 3', [1.5, undefined, undefined]],
  ['All 3', 'This one', [1.5, 1.5, 1.5]],
])('saves a value that still rests for %s, though %s is chosen meanwhile', async (first, then, sizes) => {
  const editor = await open({ placed: spots });
  await select(editor, 'one');
  choose(first);
  /* No blur: a finger on a button leaves the focus where it was. */
  fireEvent.change(screen.getByRole('slider', { name: 'Size' }), { target: { value: '1.5' } });
  choose(then);
  await waitFor(() => expect(editor.arena().layout.map(({ thing }) => thing?.size)).toEqual(sizes));
  await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
  expect(editor.arena().layout.map(({ thing }) => thing?.size)).toEqual(sizes);
});

it('is not there for the only one of its kind', async () => {
  const editor = await open({ placed: { one: spots.one } });
  await select(editor, 'one');
  expect(who()).toBeNull();
});

it('saves a level’s things as one step, shows them on the way, and sends one command for a setting', async () => {
  const onCommand = vi.fn();
  const manifest = { gizmos, controls: [health] } as never;
  const editor = await open({ at: 'stage', doc: crates(spots), manifest, onCommand });
  await select(editor, 'one');
  choose('All 3');
  slide('Health', 6);
  expect(onCommand).toHaveBeenCalledExactlyOnceWith({
    ...{ op: 'set', control: 'foe.health', targets: ['one', 'two', 'three'], value: 6 },
  });
  editor.game.applyDesign.mockClear();
  slide('Size', 1.5);
  const sizes = (doc: ReturnType<OpenEditor['session']>['doc']) =>
    Object.values(doc.entities).map(({ props }) => (props.thing as { size?: number } | undefined)?.size);
  expect(sizes(editor.game.applyDesign.mock.calls[0]![1])).toEqual([1.5, 1.5, 1.5]);
  await waitFor(() => expect(editor.posted).toHaveBeenCalledOnce());
  await settle();
  expect(sizes(editor.session().doc)).toEqual([1.5, 1.5, 1.5]);
});
