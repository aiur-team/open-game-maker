import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorView } from '@ogm/contracts/game';

import { useCanvasView } from '../canvas-view';
import { frameControls } from '../frame-controls';
import { cleanUp, creator, KINDS, on, openTools, pointer, settle } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

const HOME: EditorView = { pan: [0, 0], zoom: 1 };
beforeEach(() => void vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }));
afterEach(() => {
  cleanUp();
  vi.useRealTimers();
});
const wait = (ms = 100) => act(() => vi.advanceTimersByTime(ms));

/** A game with the hook, on a stage of 400 by 800. */
async function openGame({ named = true } = {}) {
  const setView = vi.fn<(view: EditorView) => void>();
  let lost = () => {};
  const supports = vi.fn((name: string) => named && name === 'camera');
  const onViewLost = (callback: () => void) => ((lost = callback), () => {});
  const editor = await openTools({ size: 'desktop', sees: { supports, setView, onViewLost } });
  editor.choose('Hand');
  return { editor, setView, supports, lose: () => act(() => lost()), last: () => setView.mock.calls.at(-1)?.[0] };
}
/** Where the game draws what it drew at this page point with its own view. */
const drawnAt = ({ pan, zoom }: EditorView, x: number, y: number) => [
  (0.5 + (x / 400 - 0.5) * zoom + pan[0]) * 400,
  44 + (0.5 + ((y - 44) / 800 - 0.5) * zoom + pan[1]) * 800,
];

it.each(KINDS)("moves the game's own camera by %s, and not its picture", async (kind) => {
  const { editor, last } = await openGame();
  const hand = pointer(editor.surface(), kind);
  hand.down(200, 444);
  hand.move(-900, 444);
  hand.up(-900, 444);
  wait();
  /* Further than the picture would go. */
  expect(last()).toEqual({ pan: [-2.75, 0], zoom: 1 });
  expect(editor.picture.style.transform).toBe('');
});

it('keeps what is under two fingers there, and lets them make the level small', async () => {
  const { editor, last } = await openGame();
  const [first, second] = [pointer(editor.surface()), pointer(editor.surface(), 'touch', 2)];
  first.down(150, 300);
  second.down(250, 300);
  first.move(60, 500);
  second.move(310, 500);
  wait();
  expect(last()!.zoom).toBe(2.5);
  const [left, top] = drawnAt(last()!, 150, 300);
  expect(left).toBeCloseTo(60);
  expect(top).toBeCloseTo(500);
  expect(drawnAt(last()!, 250, 300)[0]).toBeCloseTo(310);
  second.move(61, 500);
  wait();
  expect(last()!.zoom).toBe(0.25);
  second.move(2000, 500);
  wait();
  expect(last()!.zoom).toBe(4);
});

it('tells the game at most every 33 ms, and always the last view', async () => {
  const { editor, setView, last } = await openGame();
  const hand = pointer(editor.surface(), 'mouse');
  hand.down(0, 444);
  for (let step = 1; step <= 100; step += 1) {
    hand.move(step * 4, 444);
    wait(5);
  }
  expect(setView.mock.calls.length).toBeGreaterThan(10);
  expect(setView.mock.calls.length).toBeLessThanOrEqual(Math.ceil(500 / 33) + 1);
  wait();
  expect(last()).toEqual({ pan: [1, 0], zoom: 1 });
});

it('goes home when Hand is pressed again, and when the game plays', async () => {
  const { editor, last } = await openGame();
  await act(async () => void fireEvent.keyDown(editor.surface(), { key: 'ArrowLeft' }));
  wait();
  expect(last()).not.toEqual(HOME);
  editor.choose('Hand');
  wait();
  expect(last()).toEqual(HOME);

  fireEvent.keyDown(editor.surface(), { key: 'ArrowLeft' });
  wait();
  expect(last()).not.toEqual(HOME);
  editor.play(true);
  expect(last()).toEqual(HOME);
  expect(useCanvasView.getState()).toMatchObject({ x: 0, y: 0, zoom: 1, inGame: undefined });
});

it('tells a game that started again, or whose arena was put back, where the view is', async () => {
  const { editor, setView, lose, last } = await openGame();
  lose();
  expect(setView).not.toHaveBeenCalled();
  fireEvent.keyDown(editor.surface(), { key: 'ArrowLeft' });
  wait();
  const view = last();
  setView.mockClear();
  lose();
  wait();
  expect(setView.mock.calls).toEqual([[view]]);
});

it('finds and boxes a thing where the game says it is now, as big as it is drawn', async () => {
  const { editor } = await openGame();
  vi.useRealTimers();
  await act(async () => void editor.arena().edit(() => [{ id: 'one', enemy: 'brute', position: [5, 0, 10] }]));
  editor.choose('Select');
  await creator('mouse').tap(editor, ...on(0.5, 0.5));
  fireEvent.wheel(editor.surface(), { clientX: 0, clientY: 44, deltaY: -400 * Math.log(2) });
  await settle();
  const { left, width } = document.querySelector<HTMLElement>('.ent')!.style;
  expect(width).toBe('300px');
  expect(left).toBe('calc(50% - 150px)');
});

it.each(KINDS)('moves the picture by %s in a game without the hook, and sends nothing', async (kind) => {
  const { editor, setView, lose } = await openGame({ named: false });
  const hand = pointer(editor.surface(), kind);
  hand.down(200, 444);
  hand.move(260, 444);
  hand.up(260, 444);
  lose();
  editor.choose('Hand');
  wait();
  expect(editor.picture.style.transform).toBe('translate(60px, 0px) scale(1)');
  expect(setView).not.toHaveBeenCalled();
});

it('waits with the view for a game on its way to Edit', async () => {
  const setView = vi.fn(() => true);
  let there = () => {};
  const controls = frameControls({ setView }, () => new Promise<void>((done) => (there = done)));
  controls.setView?.(HOME);
  await Promise.resolve();
  expect(setView).not.toHaveBeenCalled();
  there();
  await vi.waitFor(() => expect(setView).toHaveBeenCalledWith(HOME));
});
