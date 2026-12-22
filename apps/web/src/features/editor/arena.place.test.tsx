import { act, cleanup, renderHook } from '@testing-library/react';
import { BRIDGE_MAX_BYTES, type ArenaPlacement } from '@ogm/contracts/browser';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import * as notify from '../../lib/notify/slice';
import { useArena } from './arena';
import type { GameFrameController } from './frame';

afterEach(cleanup);

const slime = { id: 'slime', label: 'Slime', data: { hp: 17 } };
const point = { x: 0.5, y: 0.5 };
type Refusal = { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string };

/** An open arena with the slime picked, over a game that puts each thing one cell further along. */
function openArena() {
  let sequence = 0;
  let report!: (failure: Refusal) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  const send = vi.fn<(update: { phase: string; layout: unknown[] }) => string>(() => `arena-${++sequence}`);
  const project = vi.fn(async (): Promise<[number, number, number] | null> => [project.mock.calls.length, 0, 0]);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof report) => ((report = callback), vi.fn()),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
    project,
  } as unknown as GameFrameController;
  const { result } = renderHook(() => useArena(frame, 'game', vi.fn()));
  act(() => result.current.select(slime));
  const last = () => send.mock.results.at(-1)!.value as string;
  return {
    arena: () => result.current,
    last,
    project,
    send,
    place: () => act(() => result.current.place(point)),
    /** The game's own arena refuses a change it was sent, the last one unless told otherwise. */
    refuse: (operationId = last()) =>
      act(() => report({ phase: 'edit', operationId, message: 'Error: no room there' })),
    closed: () => act(() => applied({ phase: 'close', operationId: last() })),
  };
}

describe('opening', () => {
  it('shows what is placed, once, with nothing picked', async () => {
    const { arena, closed, place, send } = openArena();
    await place();
    const { layout } = arena();
    act(() => arena().close());
    // The game has not left the arena yet.
    act(() => arena().open());
    expect(send).toHaveBeenLastCalledWith({ phase: 'close', layout });
    closed();
    send.mockClear();
    act(() => arena().open());
    act(() => arena().open());
    expect(send.mock.calls).toEqual([[{ phase: 'edit', layout }]]);
    expect(arena()).toMatchObject({ active: true, playing: false, selected: undefined, layout });
  });
});

describe('placing', () => {
  it('is one change to the layout and gives the new thing’s id', async () => {
    const { arena, place, send } = openArena();
    send.mockClear();
    const id = await place();
    const thing = { id, enemy: 'slime', position: [1, 0, 0], data: { hp: 17 } };
    expect(arena().layout).toEqual([thing]);
    expect(send.mock.calls).toEqual([[{ phase: 'edit', layout: [thing] }]]);
  });

  it('gives nothing and changes nothing where the game has no spot', async () => {
    const { arena, place, project, send } = openArena();
    project.mockResolvedValue(null);
    send.mockClear();
    expect(await place()).toBeUndefined();
    expect(arena().layout).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('gives nothing when the layout and its longest ids are one byte too long for the bridge', async () => {
    const { arena, place, send } = openArena();
    const thing = { id: 'x'.repeat(36), enemy: 'slime', position: [1, 0, 0], data: '' };
    const message = (payload: object) =>
      JSON.stringify({ v: 1, id: 'x'.repeat(64), t: 'editor.arena', payload: { phase: 'reset', ...payload } });
    const room = BRIDGE_MAX_BYTES - message({ layout: [thing], operationId: 'x'.repeat(64) }).length;
    const oversized = 'x'.repeat(room + 1);
    expect(message({ layout: [{ ...thing, data: oversized }] }).length).toBeLessThanOrEqual(BRIDGE_MAX_BYTES);
    act(() => arena().select({ ...slime, data: oversized }));
    send.mockClear();
    expect(await place()).toBeUndefined();
    expect(arena()).toMatchObject({ layout: [], error: expect.stringContaining('The arena is full') });
    expect(send).not.toHaveBeenCalled();
    act(() => arena().select({ ...slime, data: oversized.slice(1) }));
    expect(await place()).toEqual(expect.any(String));
  });

  it('names the approved asset it places, and none for the game’s own things', async () => {
    const { arena, place } = openArena();
    act(() => arena().select({ id: 'monsters', label: 'Skeleton' }, 't1:kit/skeleton@default'));
    await place();
    act(() => arena().select(slime));
    await place();
    expect(arena().layout).toEqual([
      { id: expect.any(String), enemy: 'monsters', asset: 't1:kit/skeleton@default', position: [1, 0, 0] },
      { id: expect.any(String), enemy: 'slime', position: [2, 0, 0], data: { hp: 17 } },
    ]);
  });

  it('puts the card down without closing the arena', async () => {
    const { arena, place, send } = openArena();
    send.mockClear();
    act(() => arena().disarm());
    expect(arena()).toMatchObject({ active: true, selected: undefined });
    expect(await place()).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('a change the game refuses after it was made', () => {
  let toast: MockInstance<typeof notify.pushToast>;
  beforeEach(() => void (toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined)));
  afterEach(() => toast.mockRestore());

  it('leaves the new thing out again, shows the game the layout before it, and gives the game’s reason', async () => {
    const { arena, last, place, refuse, send } = openArena();
    await place();
    const before = structuredClone(arena().layout);
    await place();
    refuse();
    expect(arena()).toMatchObject({ layout: before, error: undefined });
    expect(toast.mock.calls).toEqual([['no room there']]);
    expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: before });
    // The game can refuse that layout too: there is nothing left to take back, so nothing more is sent.
    const again = last();
    send.mockClear();
    refuse(again);
    expect(arena().layout).toEqual(before);
    expect(send).not.toHaveBeenCalled();
  });

  it('takes back what was built on it, whatever the game answers to that', async () => {
    const { arena, last, place, refuse, send } = openArena();
    await place();
    const refused = last();
    await place();
    const later = last();
    refuse(refused);
    expect(arena().layout).toEqual([]);
    refuse(later);
    expect(arena().layout).toEqual([]);
    expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [] });
  });

  it('puts a thing back that the game would not remove', async () => {
    const { arena, place, refuse } = openArena();
    const id = (await place())!;
    act(() => arena().remove(id));
    expect(arena().layout).toEqual([]);
    refuse();
    expect(arena().layout).toEqual([expect.objectContaining({ id })]);
  });

  it('stays out when the arena opens again, if it was closed meanwhile', async () => {
    const { arena, closed, last, place, refuse, send } = openArena();
    await place();
    const edit = last();
    act(() => arena().close());
    refuse(edit);
    expect(toast.mock.calls).toEqual([['no room there']]);
    closed();
    act(() => arena().select(slime));
    expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [] });
  });
});

describe('a change to the layout as one step', () => {
  const forward = (layout: ArenaPlacement[]) =>
    layout.map((entry): ArenaPlacement => ({ ...entry, position: [5, 0, 5] }));

  it('opens a closed arena and shows the game all of it at once', async () => {
    const { arena, closed, place, send } = openArena();
    await place();
    await place();
    act(() => arena().close());
    closed();
    send.mockClear();
    act(() => expect(arena().edit(forward)).toBe(true));
    expect(arena().active).toBe(true);
    expect(arena().layout.map(({ position }) => position)).toEqual([
      [5, 0, 5],
      [5, 0, 5],
    ]);
    expect(send.mock.calls).toEqual([[{ phase: 'edit', layout: arena().layout }]]);
  });

  it('is not made while the game plays', async () => {
    const { arena, place, send } = openArena();
    await place();
    act(() => arena().play());
    send.mockClear();
    act(() => expect(arena().edit(forward)).toBe(false));
    expect(arena().layout).toEqual([expect.objectContaining({ position: [1, 0, 0] })]);
    expect(send).not.toHaveBeenCalled();
  });

  it('is told at once with the layout before it, and one the game refused without', async () => {
    const { arena, place, refuse } = openArena();
    const heard = vi.fn();
    const stop = arena().watch(heard);
    await place();
    const placed = arena().layout;
    act(() => {
      arena().edit(forward);
      expect(heard.mock.calls).toEqual([
        [placed, []],
        [forward(placed), placed],
      ]);
    });
    /* Nothing changed, so there is nothing to tell. */
    act(() => void arena().edit((layout) => [...layout]));
    expect(heard).toHaveBeenCalledTimes(2);
    refuse();
    expect(heard).toHaveBeenLastCalledWith(forward(placed), undefined);
    stop();
    await place();
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
