import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ArenaPlacement } from '@ogm/contracts/browser';

import { useArena, type ArenaControls } from './arena';
import type { GameFrameController } from './frame';

afterEach(cleanup);

const update = (arena: ArenaControls, id: string, change: Partial<ArenaPlacement>) =>
  void arena.edit((layout) => layout.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));

async function placeTwo() {
  const send = vi.fn();
  const frame = {
    editorArena: send,
    setMode: vi.fn(),
    focusGame: vi.fn(),
    project: vi.fn(async (x: number) => [x, 0, 2]),
  } as unknown as GameFrameController;
  const { result } = renderHook(() => useArena(frame, 'game', vi.fn()));
  act(() => result.current.select({ id: 'slime', label: 'Slime', data: { level: 3 } }));
  await act(async () => result.current.place({ x: 1, y: 0 }));
  await act(async () => result.current.place({ x: 4, y: 0 }));
  const [first, second] = result.current.layout;
  return { result, frame, send, first: first!, second: second! };
}

it('moves one placed thing and changes its data, and the game takes each change at once', async () => {
  const { result, send, first, second } = await placeTwo();

  act(() => update(result.current, second.id, { data: { level: 5, patrol: true } }));
  const grown = { ...second, data: { level: 5, patrol: true } };
  expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [first, grown] });

  act(() => update(result.current, second.id, { position: [7, 0, 9] }));
  const moved = { ...grown, position: [7, 0, 9] };
  expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [first, moved] });
  expect(result.current.layout).toEqual([first, moved]);
});

it('is heard with the layout before it, so that Undo can go back to that', async () => {
  const { result, first, second } = await placeTwo();
  const heard = vi.fn();
  result.current.watch(heard);
  act(() => update(result.current, second.id, { data: { level: 5 } }));
  expect(heard.mock.calls).toEqual([
    [
      [first, { ...second, data: { level: 5 } }],
      [first, second],
    ],
  ]);
});

it('changes nothing while the arena is being played', async () => {
  const { result, send, first, second } = await placeTwo();
  act(() => result.current.play());
  send.mockClear();

  act(() => update(result.current, first.id, { position: [9, 0, 9] }));
  expect(send).not.toHaveBeenCalled();
  expect(result.current.layout).toEqual([first, second]);
});

it('opens a closed arena again to change what is still placed in it', async () => {
  const { result, send, first, second } = await placeTwo();
  act(() => result.current.close());
  expect(result.current.active).toBe(false);

  act(() => update(result.current, first.id, { position: [9, 0, 9] }));
  expect(result.current.active).toBe(true);
  expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [{ ...first, position: [9, 0, 9] }, second] });
});

it.each([
  ['a slider has', 'range', 1],
  ['somebody writes in a field that has', 'text', 0],
])('starts a fight while %s the focus', async (_, type, given) => {
  const { result, frame } = await placeTwo();
  const field = Object.assign(document.createElement('input'), { type });
  document.body.append(field);
  field.focus();
  act(() => result.current.play());
  expect(frame.focusGame).toHaveBeenCalledTimes(given);
  field.remove();
});
