import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorPreset } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api }));
vi.mock('../../../lib/notify/slice', () => ({ pushToast }));

import { ApiError } from '../../../lib/api/client';
import type { Saved } from '../saved';
import { renderEditor } from '../shell/shell.testing';
import Controls from '../slots/controls';
import Settings from '../slots/settings';
import type { EditorIntent } from '../transactions';

const number = (id: string, label: string, value: number, extra = {}) =>
  ({
    ...{ id, label, scope: 'global', path: `/globals/${id}`, default: value, ...extra },
    widget: { kind: 'slider', min: 0, max: 100 },
  }) as unknown as ControlDecl;
const hearts = number('hero.hearts', 'Hearts', 5);
const taken = number('hero.damagetaken', 'Damage taken', 100);
const low = number('room.low', 'Fewest', 2, { below: { control: 'room.high' } });
const high = number('room.high', 'Most', 6);
const gentle = { id: 'gentle', label: 'Gentle', values: { 'hero.hearts': 8, 'hero.damagetaken': 50 } };
const normal = { id: 'normal', label: 'Normal', values: { 'hero.hearts': 5, 'hero.damagetaken': 100 } };

type Preset = Saved<{ values: Record<string, unknown> }>;
const stored = (id: string, label: string, values: Record<string, unknown>, list = 'arena/settings'): Preset => ({
  ...{ id, list, label, body: { values }, createdBy: 'creator', updatedAt: '2026-12-01T10:00:00.000Z' },
});
/** The routes over the presets, as the server keeps them. */
let saved: Preset[];
let writes: { method: string; id?: string; json: object }[];
let refuse: Error | undefined;
const gone = new Map<string, Preset>();
let game = 0;
async function answer(url: string, { method = 'GET', json = {} }: { method?: string; json?: object } = {}) {
  const [, rest] = url.split('/editor/saved/preset');
  if (rest === undefined) return { sources: [] };
  if (method === 'GET') return { saved: [...saved] };
  const id = rest.slice(1) || undefined;
  writes.push({ method, id, json });
  if (refuse) throw refuse;
  const { deleted, ...change } = json as { deleted?: boolean };
  const next = { ...(saved.find((one) => one.id === id) ?? gone.get(id!) ?? stored('new', '', {})), ...change };
  saved = [...saved.filter((one) => one.id !== next.id), ...(deleted ? [] : [next])];
  if (deleted) gone.set(next.id, next);
  return next;
}

beforeEach(() => {
  game += 1;
  [saved, writes, refuse] = [[], [], undefined];
  gone.clear();
  api.mockImplementation(answer);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** The arena's gear, or its "Heroes" chip, over a design that takes each change at once. */
function open({
  presets = [gentle, normal],
  controls = [hearts, taken],
  globals = {},
  chip = false,
  session = {},
}: {
  presets?: EditorPreset[];
  controls?: ControlDecl[];
  globals?: Record<string, unknown>;
  chip?: boolean;
  session?: object;
} = {}) {
  const set = { controls: controls.map(({ id }) => id), presets };
  const edits: EditorIntent[] = [];
  const editor = renderEditor({
    gameId: `game-${game}`,
    categories: [
      {
        ...{ id: 'arena', label: 'Arena', icon: 'sliders', settings: set },
        subcategories: [{ id: 'heroes', label: 'Heroes', kind: 'controls', ...set }],
      },
    ],
    manifest: { controls: [hearts, taken, low, high] } as never,
    slots: { settings: Settings, controls: Controls },
    session: { doc: { schemaVersion: 1, globals, entities: {} }, ...session } as never,
  });
  const show = (doc: DesignDoc) => {
    act(() => editor.sessionStore.setState({ doc }));
    editor.update();
  };
  act(() =>
    editor.sessionStore.setState({
      async edit(make) {
        const intent = make(editor.sessionStore.getState().doc);
        if (!intent) return;
        edits.push(intent);
        show(intent.doc);
      },
    }),
  );
  if (!chip) fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  return { edits, show, globals: () => editor.sessionStore.getState().doc.globals };
}
const row = () => within(screen.getByRole('group', { name: 'Presets' }));
const names = () =>
  row()
    .getAllByRole('button')
    .map((one) => one.getAttribute('aria-label') ?? one.textContent);
const lit = () =>
  row()
    .queryAllByRole('button', { pressed: true })
    .map((one) => one.textContent);
const press = async (name: string) => {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name }));
};
const KEEP = 'Keep these values as a preset';
const CHANGE = 'Change your presets';
const keepAs = async (label: string) => {
  await press(KEEP);
  fireEvent.change(screen.getByRole('textbox', { name: 'Preset name' }), { target: { value: label } });
  await press('Save');
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Preset name' })).toBeNull());
};

it('sets only the values that differ, as one step, and Undo takes them all back', () => {
  const { edits, show, globals } = open({ globals: { 'hero.hearts': 8 } });
  const before = edits.length;
  fireEvent.click(screen.getByRole('button', { name: 'Gentle' }));
  expect(edits.slice(before)).toMatchObject([
    { label: 'Gentle', commands: [{ op: 'set', control: 'hero.damagetaken', targets: 'global', value: 50 }] },
  ]);
  expect(globals()).toEqual({ 'hero.hearts': 8, 'hero.damagetaken': 50 });
  expect(lit()).toEqual(['Gentle']);
  show(edits[0]!.beforeDoc!);
  expect(globals()).toEqual({ 'hero.hearts': 8 });
  fireEvent.click(screen.getByRole('button', { name: 'Normal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Normal' }));
  expect(edits).toHaveLength(2);
});

it('is lit only while every value it names is the current one', () => {
  const { show } = open();
  expect(lit()).toEqual(['Normal']);
  show({ schemaVersion: 1, globals: { 'hero.hearts': 6 }, entities: {} });
  expect(lit()).toEqual([]);
});

it('skips what the game no longer has or takes, with one message', () => {
  const values = { 'hero.hearts': 7, 'hero.gone': 1, 'hero.damagetaken': 900 };
  const { edits } = open({ presets: [{ id: 'old', label: 'Old', values }] });
  fireEvent.click(screen.getByRole('button', { name: 'Old' }));
  expect(edits[0]!.commands).toEqual([{ op: 'set', control: 'hero.hearts', targets: 'global', value: 7 }]);
  expect(pushToast.mock.calls).toEqual([['2 settings are no longer in the game']]);
  expect(lit()).toEqual(['Old']);
});

it('moves the setting that has to stay above one of its values', () => {
  const { globals } = open({ controls: [low], presets: [{ id: 'full', label: 'Full', values: { 'room.low': 9 } }] });
  fireEvent.click(screen.getByRole('button', { name: 'Full' }));
  expect(globals()).toEqual({ 'room.low': 9, 'room.high': 9 });
  expect(lit()).toEqual(['Full']);
});

it('keeps the values of now under a name, for this list only', async () => {
  saved = [stored('p0', 'Elsewhere', { 'hero.hearts': 1 }, 'arena/heroes')];
  open({ globals: { 'hero.hearts': 7 } });
  await keepAs(' Calm ');
  const body = { values: { 'hero.hearts': 7, 'hero.damagetaken': 100 } };
  expect(writes).toEqual([{ method: 'POST', id: undefined, json: { list: 'arena/settings', label: 'Calm', body } }]);
  expect(names()).toEqual(['Gentle', 'Normal', 'Calm', KEEP, CHANGE]);
  expect(lit()).toEqual(['Calm']);
  expect(screen.getByRole('button', { name: KEEP })).toHaveFocus();
  cleanup();
  /* On another device: the same server, a page that never saw it. */
  open({ chip: true });
  await waitFor(() => expect(names()).toContain('Elsewhere'));
  expect(names()).not.toContain('Calm');
});

it('ends the list while there is none, and goes above the settings with the first', async () => {
  open({ presets: [], globals: { 'hero.hearts': 7 } });
  const isAbove = (name: string) =>
    (screen.getByRole('button', { name }).compareDocumentPosition(screen.getByRole('slider', { name: 'Hearts' })) &
      Node.DOCUMENT_POSITION_FOLLOWING) >
    0;
  expect(isAbove(KEEP)).toBe(false);
  await keepAs('Calm');
  expect(names()).toEqual(['Calm', KEEP, CHANGE]);
  expect(isAbove(KEEP)).toBe(true);
  expect(screen.getByRole('button', { name: KEEP })).toHaveFocus();
});

it('gives a saved one new values under its own name, and offers that name after it was used', async () => {
  saved = [stored('p1', 'Calm', { 'hero.hearts': 9 }), stored('p2', 'Calm', { 'hero.hearts': 1 }, 'arena/heroes')];
  const { show } = open();
  await press('Calm');
  show({ schemaVersion: 1, globals: { 'hero.hearts': 7 }, entities: {} });
  await press(KEEP);
  expect(screen.getByRole('textbox', { name: 'Preset name' })).toHaveValue('Calm');
  await press('Save');
  await waitFor(() => expect(names().filter((name) => name === 'Calm')).toHaveLength(1));
  const body = { values: { 'hero.hearts': 7, 'hero.damagetaken': 100 } };
  expect(writes).toEqual([{ method: 'PATCH', id: 'p1', json: { body, seen: '2026-12-01T10:00:00.000Z' } }]);
});

it('says that somebody else saved it since it was used, and replaces theirs only with the next save', async () => {
  saved = [stored('p1', 'Calm', { 'hero.hearts': 9 })];
  const { show } = open();
  await press('Calm');
  show({ schemaVersion: 1, globals: { 'hero.hearts': 7 }, entities: {} });
  const theirs = '2026-12-01T11:00:00.000Z';
  saved = [{ ...saved[0]!, updatedAt: theirs }];
  refuse = new ApiError(409, { error: 'saved_changed' });
  await press(KEEP);
  await press('Save');
  const message = 'Not saved: someone else saved this preset too. Save again to replace theirs.';
  await waitFor(() => expect(pushToast).toHaveBeenCalledWith(message));
  refuse = undefined;
  await press('Save');
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes.map(({ json }) => json)).toEqual([
    expect.objectContaining({ seen: '2026-12-01T10:00:00.000Z' }),
    expect.objectContaining({ seen: theirs }),
  ]);
});

it('deletes its maker’s presets, never the game’s, and brings one back', async () => {
  saved = [stored('p1', 'Calm', { 'hero.hearts': 9 })];
  open();
  await press(CHANGE);
  expect(names()).toEqual(['Gentle', 'Normal', 'Delete Calm', KEEP, CHANGE]);
  await press('Delete Calm');
  await press('Bring Calm back');
  await waitFor(() => expect(names()).toContain('Delete Calm'));
  expect(writes.map(({ json }) => json)).toEqual([{ deleted: true }, { deleted: false }]);
  await press('Delete Calm');
  await waitFor(() => expect(names()).toContain('Bring Calm back'));
  await press(CHANGE);
  expect(names()).toEqual(['Gentle', 'Normal', KEEP, CHANGE]);
});

it('says that there is no room, and keeps the typed name', async () => {
  refuse = new ApiError(409, { error: { code: 'saved_limit_reached' } } as never);
  open();
  await press(KEEP);
  fireEvent.change(screen.getByRole('textbox', { name: 'Preset name' }), { target: { value: 'Calm' } });
  await press('Save');
  await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Not saved. Delete a preset first.'));
  expect(screen.getByRole('textbox', { name: 'Preset name' })).toHaveValue('Calm');
});

it('waits while the design cannot be changed, and is not there for a single setting without presets', () => {
  open({ session: { readOnly: true } });
  expect(screen.getByRole('button', { name: 'Gentle' })).toBeDisabled();
  expect(screen.getByRole('button', { name: KEEP })).toBeDisabled();
  cleanup();
  open({ presets: [], controls: [hearts] });
  expect(screen.queryByRole('group', { name: 'Presets' })).toBeNull();
});
