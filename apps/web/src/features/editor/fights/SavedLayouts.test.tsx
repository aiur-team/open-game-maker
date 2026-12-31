import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import type { ArenaPlacement } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api }));
vi.mock('../../../lib/notify/slice', () => ({ pushToast }));
vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

import { ApiError } from '../../../lib/api/client';
import type { ArenaControls } from '../arena';
import { renderEditor } from '../shell/shell.testing';
import Settings from '../slots/settings';
import type { SavedFight } from './SavedLayouts';

const thing = (id: string, enemy = 'brute', data?: object): ArenaPlacement => ({
  ...{ id, enemy, position: [3, 0, 2] },
  ...(data && { data }),
});
const fight = (id: string, label: string, body: ArenaPlacement[], day = 1): SavedFight => ({
  ...{ id, label, body, createdBy: 'creator' },
  updatedAt: `2026-12-0${day}T10:00:00.000Z`,
});

/** The routes over a list, as the server keeps it. */
let saved: SavedFight[];
let refuse: Error | undefined;
let writes: { method: string; id?: string; json: { label?: string; body?: ArenaPlacement[]; deleted?: boolean } }[];
let game = 0;
async function answer(url: string, { method = 'GET', json = {} }: { method?: string; json?: object } = {}) {
  const [, rest] = url.split('/editor/saved/fight');
  if (rest === undefined) return { sources: [] };
  if (method === 'GET') return { saved: [...saved] };
  const id = rest.slice(1) || undefined;
  writes.push({ method, id, json });
  if (refuse) throw refuse;
  const before = saved.find((entry) => entry.id === id) ?? gone.get(id!) ?? fight('new', '', []);
  const { deleted, ...change } = json as { deleted?: boolean };
  const next = {
    ...before,
    ...change,
    updatedAt: '2026-12-09T10:00:00.000Z',
  };
  saved = [...saved.filter((entry) => entry.id !== next.id), ...(deleted ? [] : [next])];
  if (deleted) gone.set(next.id, next);
  return next;
}
const gone = new Map<string, SavedFight>();

let layout: ArenaPlacement[];
let edits: number;
let place: (next: ArenaPlacement[]) => void;
/** The arena's gear over an arena that holds a layout. */
function openGear(placed: ArenaPlacement[], more: Partial<ArenaControls> = {}, session = {}) {
  layout = placed;
  edits = 0;
  function Gear(props: Parameters<typeof Settings>[0]) {
    const [, draw] = useState(0);
    place = (next) => {
      layout = next;
      draw((count) => count + 1);
    };
    return <Settings {...props} />;
  }
  const arena = {
    ...{ active: true, available: true, pending: 0, playing: false, recoveryRequired: false, close: vi.fn() },
    get layout() {
      return layout;
    },
    edit(change: (now: ArenaPlacement[]) => ArenaPlacement[]) {
      edits += 1;
      place(change(layout));
      return true;
    },
    ...more,
  };
  renderEditor({ gameId: `game-${game}`, slots: { settings: Gear }, arena: arena as never, session });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
}
const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await waitFor(() => expect(button(name)).toBeEnabled());
  fireEvent.click(button(name));
};
const nameField = () => screen.getByRole('textbox', { name: 'Layout name' });
const rows = () =>
  within(screen.getByRole('region', { name: 'Layouts' }))
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label') ?? row.textContent)
    .filter((name) => !/^(Delete|Close)/u.test(name));

beforeEach(() => {
  game += 1;
  saved = [];
  writes = [];
  refuse = undefined;
  gone.clear();
  api.mockImplementation(answer);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('saves what is placed, with the numbers of every enemy, under the next free name', async () => {
  saved = [fight('f1', 'Fight 1', [thing('x')])];
  const placed = [thing('a', 'brute', { health: 150, damage: 2 }), { ...thing('b'), wave: 2 } as ArenaPlacement];
  openGear(placed);
  await press('Save layout');
  expect(nameField()).toHaveValue('Fight 2');
  expect(nameField()).toHaveFocus();
  fireEvent.change(nameField(), { target: { value: ' Spears ' } });
  await press('Save');
  await waitFor(() => expect(button('Save layout')).toHaveFocus());
  expect(writes).toEqual([{ method: 'POST', id: undefined, json: { label: 'Spears', body: placed } }]);
});

it('replaces the loaded fight when it is saved under its name: no pile of copies', async () => {
  saved = [fight('f1', 'Spears', [thing('a'), thing('b')]), fight('f2', 'Boss', [thing('c')], 2)];
  openGear([]);
  await press('Load layout');
  await press('Spears2 things');
  act(() => place([...layout, thing('d')]));
  await press('Save layout');
  expect(nameField()).toHaveValue('Spears');
  await press('Save');
  await waitFor(() => expect(button('Save layout')).toBeVisible());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ method: 'PATCH', id: 'f1' });
  expect(writes[0]!.json.body).toHaveLength(3);
  await press('Load layout');
  await waitFor(() => expect(rows()).toEqual(['Spears3 things', 'Boss1 thing']));
});

it('does not offer the loaded fight’s name for things that are not from it', async () => {
  saved = [fight('f1', 'Spears', [thing('a')])];
  openGear([thing('mine')]);
  await press('Load layout');
  await press('Spears1 thing');
  /* As Undo leaves it. One press on Save would replace Spears with it. */
  act(() => place([thing('mine')]));
  await press('Save layout');
  expect(nameField()).toHaveValue('Fight 1');
});

it('offers the name of what stands there when two saved fights share things', async () => {
  saved = [fight('f1', 'Spears', [thing('a')]), fight('f2', 'Boss', [thing('a'), thing('b')], 2)];
  openGear([]);
  await press('Load layout');
  await press('Spears1 thing');
  /* As Undo leaves it when Boss was there before. */
  act(() => place(saved[1]!.body));
  await press('Save layout');
  expect(nameField()).toHaveValue('Boss');
});

it('replaces the loaded one of two fights with the same name', async () => {
  saved = [fight('f1', 'Spears', [thing('a')]), fight('f2', 'Spears', [thing('b')], 2)];
  openGear([]);
  await press('Load layout');
  await waitFor(() => expect(rows()).toHaveLength(2));
  fireEvent.click(screen.getAllByRole('button', { name: 'Spears1 thing' })[1]!);
  act(() => place([...layout, thing('c')]));
  await press('Save layout');
  await press('Save');
  await waitFor(() => expect(writes).toMatchObject([{ method: 'PATCH', id: 'f1' }]));
});

it('says so at once when the browser knows it is offline, and does not save later', async () => {
  openGear([thing('a')]);
  await press('Save layout');
  refuse = new Error('offline');
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  await press('Save');
  await waitFor(() => expect(pushToast).toHaveBeenCalledExactlyOnceWith('Not saved'));
});

it('lets a controller go from the name to Save and Cancel', async () => {
  openGear([thing('a')]);
  await press('Save layout');
  fireEvent.keyDown(nameField(), { key: 'ArrowRight' });
  expect(button('Save')).toHaveFocus();
  fireEvent.keyDown(button('Save'), { key: 'ArrowRight' });
  expect(button('Cancel')).toHaveFocus();
});

it('loads in one step and says what the game no longer has, without changing what is saved', async () => {
  const body = [thing('a', 'brute', { health: 9 }), thing('t', 'troll'), thing('b', 'barrel')];
  saved = [fight('f1', 'Old', body)];
  openGear([thing('mine')]);
  await press('Load layout');
  await press('Old3 things');
  expect(edits).toBe(1);
  expect(layout).toEqual([body[0], body[2]]);
  expect(pushToast).toHaveBeenCalledExactlyOnceWith('1 thing is no longer in the game');
  expect(writes).toEqual([]);
  expect(button('Load layout')).toHaveFocus();
});

it('brings a deleted fight back to its place, also after the list was closed', async () => {
  saved = [
    fight('f1', 'One', [thing('a')], 1),
    fight('f2', 'Two', [thing('b')], 2),
    fight('f3', 'Three', [thing('c')], 3),
  ];
  openGear([]);
  await press('Load layout');
  await press('Delete Two');
  await screen.findByRole('button', { name: 'Bring Two back' });
  expect(rows()).toEqual(['Three1 thing', 'Bring Two back', 'One1 thing']);
  await press('Close the layouts');
  await press('Load layout');
  await press('Bring Two back');
  await waitFor(() => expect(rows()).toEqual(['Three1 thing', 'Two1 thing', 'One1 thing']));
  expect(writes.map(({ json }) => json)).toEqual([{ deleted: true }, { deleted: false }]);
});

it.each([
  ['is out of reach', new Error('offline'), 'Not saved'],
  ['has no room', new ApiError(409, { error: 'saved_limit_reached' }), 'Not saved. Delete a layout first.'],
])('keeps the layout and its name when the server %s', async (_, error, message) => {
  openGear([thing('a')]);
  await press('Save layout');
  fireEvent.change(nameField(), { target: { value: 'Spears' } });
  refuse = error;
  await press('Save');
  await waitFor(() => expect(pushToast).toHaveBeenCalledExactlyOnceWith(message));
  expect(nameField()).toHaveValue('Spears');
  expect(layout).toHaveLength(1);
});

it('keeps Load layout and its focus while it tries again to read the saved ones', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => void vi.useRealTimers());
  const reads = () => api.mock.calls.filter(([url]) => String(url).endsWith('/editor/saved/fight')).length;
  let down = true;
  api.mockImplementation((url: string) => {
    if (!url.endsWith('/editor/saved/fight')) return answer(url);
    return down ? Promise.reject(new ApiError(404, {})) : new Promise(() => {});
  });
  openGear([thing('a')]);
  await waitFor(() => expect(button('Load layout')).toBeEnabled(), { timeout: 10_000 });
  button('Load layout').focus();
  down = false;
  const before = reads();
  await act(() => vi.advanceTimersByTimeAsync(5_100));
  expect(reads()).toBeGreaterThan(before);
  expect(button('Load layout')).toBeEnabled();
  expect(button('Load layout')).toHaveFocus();
});

it('has nothing to load before the first save, and nothing to save in an empty arena', async () => {
  openGear([]);
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.stringContaining('/editor/saved/fight'), expect.anything()),
  );
  expect(button('Load layout')).toBeDisabled();
  expect(button('Save layout')).toBeDisabled();
});

it.each([
  ['in a room', { available: false }, {}],
  ['while the arena is busy', { pending: 1 }, {}],
  ['in a read-only editor', {}, { readOnly: true }],
])('neither loads nor saves %s', async (_, arena, session) => {
  saved = [fight('f1', 'One', [thing('a')])];
  openGear([thing('a')], arena, session);
  await waitFor(() => expect(api).toHaveBeenCalled());
  await act(async () => {});
  expect(button('Load layout')).toBeDisabled();
  expect(button('Save layout')).toBeDisabled();
});
