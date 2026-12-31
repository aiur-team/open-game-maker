import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchCardDrag } from './card-drag';

let stop: () => void;
let reduce = false;
const opened = vi.fn();
const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(() => {
  reduce = false;
  opened.mockReset();
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
  document.body.innerHTML = `<div class="games-screen">
    <div class="games-grid"><button class="game-tile">Moss</button></div>
    <h1>Moss</h1><button class="play">Play</button><input />
    <div><div class="games-spotlight-actions"></div><p class="settings">Forks</p></div>
  </div><p class="chat">Hello</p>`;
  find('.game-tile').addEventListener('click', opened);
  find('.play').addEventListener('click', opened);
  stop = watchCardDrag(() => find('.games-screen'));
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

function press(selector: string, dx: number, dy = 0, pointerType = 'mouse') {
  const target = find(selector);
  const at = { pointerId: 1, isPrimary: true, button: 0, pointerType };
  fireEvent.pointerDown(target, { ...at, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(target, { ...at, clientX: 100 + dx, clientY: 100 + dy });
  return () => {
    fireEvent.pointerUp(target, { ...at, clientX: 100 + dx, clientY: 100 + dy });
    fireEvent.click(target, { detail: 1 });
  };
}

it('leans every card with a drag that starts on a card or on the details, and settles on release', () => {
  for (const start of ['.game-tile', 'h1', '.play']) {
    const release = press(start, 80, -160);
    const grid = find('.games-grid');
    expect(grid.dataset.cardDrag).toBe('mouse');
    expect(grid.style.getPropertyValue('--drag-y')).toBe('5.00deg');
    expect(grid.style.getPropertyValue('--drag-x')).toBe('10.00deg');
    release();
    expect(grid.dataset.cardDrag).toBeUndefined();
  }
  expect(opened).not.toHaveBeenCalled();
});

it('opens on a click, also after a drag, and on a key press right after one', () => {
  press('.game-tile', 4)();
  press('.play', 14)();
  expect(opened).toHaveBeenCalledTimes(2);
  press('.game-tile', 40)();
  expect(opened).toHaveBeenCalledTimes(2);
  press('.game-tile', 0)();
  expect(opened).toHaveBeenCalledTimes(3);
  const at = { pointerId: 1, isPrimary: true, button: 0, clientY: 0 };
  fireEvent.pointerDown(find('h1'), { ...at, clientX: 0 });
  fireEvent.pointerMove(find('h1'), { ...at, clientX: 90 });
  fireEvent.pointerUp(find('h1'), { ...at, clientX: 90 });
  fireEvent.click(find('.play'), { detail: 0 });
  expect(opened).toHaveBeenCalledTimes(4);
});

it('settles when the browser takes a touch for a scroll', () => {
  press('h1', 40, 0, 'touch');
  expect(find('.games-grid').dataset.cardDrag).toBe('touch');
  fireEvent.pointerCancel(find('h1'), { pointerId: 1 });
  expect(find('.games-grid').dataset.cardDrag).toBeUndefined();
});

it('leaves fields, settings, the chat and Reduce Motion alone', () => {
  press('input', 80)();
  press('.settings', 80);
  expect(find('.games-grid').dataset.cardDrag).toBeUndefined();
  press('.chat', 80);
  expect(find('.games-grid').dataset.cardDrag).toBeUndefined();
  reduce = true;
  press('h1', 80)();
  expect(find('.games-grid').dataset.cardDrag).toBeUndefined();
  expect(fireEvent.dragStart(find('h1'))).toBe(false);
  expect(fireEvent.dragStart(find('.chat'))).toBe(true);
});
