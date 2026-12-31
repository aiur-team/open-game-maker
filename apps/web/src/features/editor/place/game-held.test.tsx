import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HeldAnswer, HeldMove } from '@ogm/contracts/game';

import { pointer } from '../tools/tools.testing';
import { openEditor, stubAssets } from './place.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubAssets();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ghost = () => document.querySelector<HTMLElement>('.gst');
const held = () => document.querySelector<HTMLElement>('.ev .overlay .held');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const answer: HeldAnswer = { drawn: true, position: [2, 0, 3], ok: true };

/** A game that draws what is held, and answers each question with `answers`. */
function drawingGame(answers: () => Promise<HeldAnswer> = async () => answer) {
  const holdThing = vi.fn<(thing: HeldMove) => Promise<HeldAnswer>>(() => answers());
  const releaseThing = vi.fn();
  return { holdThing, releaseThing };
}
/** Rests a finger on the Scout's card until it lifts, and carries it over the game. */
async function carry() {
  const finger = pointer(screen.getByRole('button', { name: 'Scout' }));
  finger.down(60, 700);
  await wait(450);
  finger.move(219, 284);
  await wait(50);
  return finger;
}

describe('a thing held over a game that draws it', () => {
  it('is handed over in place of the editor’s picture, and let go on the drop', async () => {
    const holds = drawingGame();
    const editor = openEditor({ holds });
    const finger = await carry();
    const [thing] = holds.holdThing.mock.calls.at(-1)!;
    expect(thing).toMatchObject({ prefab: 'scout', x: 0.5, y: 0.25 });
    expect(thing.check).toBeUndefined();
    expect(held()).toBeNull();
    expect(ghost()).not.toBeNull();
    expect(ghost()!.querySelector('img, canvas, .ci')).toBeNull();
    expect(editor.project).not.toHaveBeenCalled();
    expect(editor.arena().layout).toEqual([]);
    finger.up(200, 283);
    await wait(50);
    expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(thing.hold, 'dropped');
    expect(editor.arena().layout).toHaveLength(1);
  });

  it('is sent no more than once a frame, and seldom while it rests', async () => {
    const holds = drawingGame();
    openEditor({ holds });
    const finger = await carry();
    holds.holdThing.mockClear();
    for (let x = 200; x < 232; x += 1) finger.move(x, 283);
    await wait(16);
    expect(holds.holdThing).toHaveBeenCalledTimes(1);
    holds.holdThing.mockClear();
    await wait(2_000);
    expect(holds.holdThing.mock.calls.length).toBeGreaterThan(1);
    expect(holds.holdThing.mock.calls.length).toBeLessThan(6);
  });

  it.each([
    ['says it cannot draw this one', async () => ({ ...answer, drawn: false })],
    ['does not answer', () => Promise.reject(new Error('gone'))],
  ])('has the editor’s picture where the game %s', async (_why, answers) => {
    openEditor({ holds: drawingGame(answers) });
    await carry();
    expect(held()).not.toBeNull();
  });

  it('is taken away off the game, and handed over anew when it comes back', async () => {
    const holds = drawingGame();
    openEditor({ holds });
    const finger = await carry();
    const first = holds.holdThing.mock.calls.at(-1)![0].hold;
    finger.move(200, 700);
    await wait(50);
    expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(first, 'cancelled');
    expect(held()).not.toBeNull();
    finger.move(200, 283);
    await wait(50);
    expect(holds.holdThing.mock.calls.at(-1)![0].hold).toBeGreaterThan(first);
  });

  it.each([
    ['the pointer is cancelled', (finger: ReturnType<typeof pointer>) => finger.cancel()],
    ['the window loses the focus', () => act(() => void window.dispatchEvent(new Event('blur')))],
  ])('is taken away when %s', async (_why, giveUp) => {
    const holds = drawingGame();
    const editor = openEditor({ holds });
    const finger = await carry();
    giveUp(finger);
    await wait(50);
    expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(expect.any(Number), 'cancelled');
    expect(editor.arena().layout).toEqual([]);
  });

  it('is never handed to an older game, which keeps the editor’s picture', async () => {
    openEditor();
    await carry();
    expect(held()).not.toBeNull();
    expect(document.querySelector('.surface')).toBeNull();
  });
});

describe('a picked card aimed without a drag', () => {
  it('hangs there too when its card was picked and only the mouse points, until the press sets it down', async () => {
    const holds = drawingGame();
    const editor = openEditor({ holds });
    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    const surface = screen.getByRole('application');
    fireEvent.pointerMove(surface, { pointerType: 'mouse', clientX: 200, clientY: 244 });
    await wait(50);
    const [thing] = holds.holdThing.mock.calls.at(-1)!;
    expect(thing).toMatchObject({ prefab: 'scout', x: 0.5, y: 0.25 });
    expect(ghost()!.querySelector('img, canvas, .ci')).toBeNull();
    expect(editor.project).not.toHaveBeenCalled();
    fireEvent.click(surface, { clientX: 200, clientY: 244 });
    await wait(50);
    expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(thing.hold, 'dropped');
    expect(editor.arena().layout).toHaveLength(1);
  });

  it('follows the cursor of a keyboard or a controller, and is taken away when the card is put down', async () => {
    const holds = drawingGame();
    const editor = openEditor({ holds });
    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    const surface = screen.getByRole('application');
    surface.getBoundingClientRect = () => new DOMRect(0, 44, 400, 800);
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    await wait(50);
    const first = holds.holdThing.mock.calls.at(-1)![0];
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    await wait(50);
    const next = holds.holdThing.mock.calls.at(-1)![0];
    expect(next.hold).toBe(first.hold);
    expect(next.x).toBeGreaterThan(first.x);
    fireEvent.keyDown(window, { key: 'Escape' });
    await wait(50);
    expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(next.hold, 'cancelled');
    expect(editor.arena().layout).toEqual([]);
  });
});
