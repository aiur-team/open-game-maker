import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ArenaPlacement } from '@ogm/contracts/browser';

import { useArena } from './arena';
import type { GameFrameController } from './frame';

afterEach(cleanup);

const slime: ArenaPlacement[] = [{ id: 'slime', enemy: 'slime', position: [0, 0, 0], data: { health: 40 } }];
const brute = { id: 'brute', label: 'Brute' };

/** The arena and, in order, every mode and arena message its game was sent. */
function renderArena({ available = true } = {}) {
  const sent: unknown[] = [];
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let report!: (failure: { phase: 'play'; operationId: string; message: string }) => void;
  const frame = {
    editorArena: (update: object) => `arena-${sent.push(update)}`,
    setMode: (mode: string) => sent.push(mode),
    project: async () => [4, 0, 2],
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    onArenaError: (callback: typeof report) => ((report = callback), vi.fn()),
  } as unknown as GameFrameController;
  const setPlaying = vi.fn();
  const { result } = renderHook(() => useArena(frame, 'game', setPlaying, false, available));
  const place = async () => {
    const placed = result.current.layout.length + 1;
    await act(async () => void result.current.place({ x: 0.5, y: 0.5 }));
    await waitFor(() => expect(result.current.layout).toHaveLength(placed));
  };
  return {
    sent,
    setPlaying,
    place,
    arena: () => result.current,
    apply: (result: Parameters<typeof applied>[0]) => act(() => applied(result)),
    refuse: (operationId: string) => act(() => report({ phase: 'play', operationId, message: 'Error: not now' })),
  };
}

it('plays a tested card with nothing placed first, and gives the game back on Edit', () => {
  const { sent, setPlaying, arena } = renderArena();
  act(() => arena().test(slime));
  expect(sent).toEqual(['edit', { phase: 'play', layout: slime }, 'play']);
  expect(arena()).toMatchObject({ active: true, playing: true, layout: [] });
  expect(setPlaying).toHaveBeenLastCalledWith(true);

  act(() => arena().stop(true));
  expect(sent.slice(3)).toEqual(['edit', { phase: 'reset', layout: slime }, { phase: 'close', layout: [] }]);
  expect(arena()).toMatchObject({ active: false, playing: false });
  expect(setPlaying).toHaveBeenLastCalledWith(false);
});

it('plays the tested card again after a reset, and the placed ones once another is placed', async () => {
  const { sent, place, arena } = renderArena();
  act(() => arena().select(brute));
  await place();
  act(() => arena().test(slime));
  act(() => arena().reset());
  expect(sent.at(-1)).toEqual({ phase: 'reset', layout: slime });
  expect(arena().layout).toMatchObject([{ enemy: 'brute' }]);
  act(() => arena().play());
  expect(sent.at(-2)).toEqual({ phase: 'play', layout: slime });

  act(() => arena().reset());
  await place();
  act(() => arena().play());
  expect(sent.at(-2)).toMatchObject({ phase: 'play', layout: [{ enemy: 'brute' }, { enemy: 'brute' }] });
});

it('has the placed things back where they stood on Edit, and today’s editor closes the arena', async () => {
  const { sent, place, arena } = renderArena();
  act(() => arena().select(brute));
  await place();
  act(() => arena().play(true));
  act(() => arena().stop(true));
  expect(sent.at(-1)).toMatchObject({ phase: 'reset', layout: [{ enemy: 'brute' }] });
  expect(arena()).toMatchObject({ active: true, playing: false });
  act(() => arena().play());
  act(() => arena().stop());
  expect(sent.at(-1)).toMatchObject({ phase: 'close' });
  expect(arena().active).toBe(false);
});

it('stays on the tested card when the game does not start it, so that Play tries it again', () => {
  const { sent, setPlaying, arena, refuse } = renderArena();
  act(() => arena().test(slime));
  refuse('arena-2');
  expect(arena()).toMatchObject({ active: true, playing: false, error: 'Could not start the arena. Try again.' });
  expect(setPlaying).toHaveBeenLastCalledWith(false);
  /* Nothing is placed, which in Editor v2 sends Play on with the creator's own run. A tested card comes first. */
  act(() => arena().play(true));
  expect(sent.at(-2)).toEqual({ phase: 'play', layout: slime });
});

it('tests nothing in a room, nor until the game has closed the last test', () => {
  const room = renderArena({ available: false });
  act(() => room.arena().test(slime));
  expect(room.sent).toEqual([]);

  const { sent, arena, apply } = renderArena();
  act(() => arena().test(slime));
  act(() => arena().close());
  const count = sent.length;
  act(() => arena().test(slime));
  expect(sent).toHaveLength(count);
  apply({ phase: 'close', operationId: `arena-${count}` });
  act(() => arena().test(slime));
  expect(sent.slice(count)).toEqual(['edit', { phase: 'play', layout: slime }, 'play']);
});
