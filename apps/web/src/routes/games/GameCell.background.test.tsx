import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { holdCoverStill } from './coverStill';
import { GameCell } from './GameCell';
import * as trailers from './trailerVideo';
import type { GameSummary } from './types';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
  // The landscape panel is fixed by the stylesheet, which jsdom does not load.
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ position: 'fixed' } as CSSStyleDeclaration);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const game = (id: string) =>
  ({ id, title: id, createdAt: '', ownerId: '', repo: null, coverUrl: `/${id}.png` }) as GameSummary;
const slot = (
  <section>
    <span data-cover-slot />
  </section>
);

function grid(selected: Id | null) {
  return (
    <div>
      {(['a', 'b', 'c'] as const).map((id) => (
        <GameCell key={id} game={game(id)} selected={id === selected} openId={selected} tile={slot} spotlight={slot} />
      ))}
    </div>
  );
}

type Id = 'a' | 'b' | 'c';
// Which games' art has not arrived yet.
function stillLoading(...ids: Id[]) {
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(function (this: HTMLImageElement) {
    return !ids.some((id) => this.getAttribute('src') === `/${id}.png`);
  });
}

const outgoingArt = (root: HTMLElement) => root.querySelector('[data-game-id="a"] .game-cell-exiting img');

it('keeps the old art on top until the next art has loaded, so a selection change never empties the screen', () => {
  stillLoading('b');
  const view = render(grid('a'));
  view.rerender(grid('b'));

  act(() => vi.advanceTimersByTime(2_000));
  expect(outgoingArt(view.container)).toHaveAttribute('src', '/a.png');
  expect(outgoingArt(view.container)).toHaveAttribute('loading', 'eager');
  expect(view.container.querySelector('.game-cell-exiting')).toHaveAttribute('data-waiting');

  act(() => {
    view.container.querySelector('[data-game-id="b"] .game-cell-spotlight img')!.dispatchEvent(new Event('load'));
  });
  expect(view.container.querySelector('.game-cell-exiting')).not.toHaveAttribute('data-waiting');
  expect(outgoingArt(view.container)).not.toBeNull();

  act(() => vi.advanceTimersByTime(300));
  expect(view.container.querySelector('.game-cell-exiting')).toBeNull();
});

it('gives up on art that never arrives, so the old buttons do not stay over the new game', () => {
  stillLoading('b');
  const view = render(grid('a'));
  view.rerender(grid('b'));

  act(() => vi.advanceTimersByTime(3_300));
  expect(view.container.querySelector('.game-cell-exiting')).toBeNull();
});

it('keeps the first art up through a quick third pick, skipping the one that never loaded', () => {
  stillLoading('b', 'c');
  const view = render(grid('a'));
  view.rerender(grid('b'));
  view.rerender(grid('c'));

  expect(view.container.querySelector('[data-game-id="b"] .game-cell-exiting')).toBeNull();
  expect(outgoingArt(view.container)).not.toBeNull();

  // It now waits for the third game's art, not the second's.
  act(() => {
    view.container.querySelector('[data-game-id="c"] .game-cell-spotlight img')!.dispatchEvent(new Event('load'));
  });
  act(() => vi.advanceTimersByTime(300));
  expect(view.container.querySelector('.game-cell-exiting')).toBeNull();
});

it('drops a waiting panel when the game is closed', () => {
  stillLoading('b');
  const view = render(grid('a'));
  view.rerender(grid('b'));
  view.rerender(grid(null));

  expect(view.container.querySelector('[data-game-id="a"] .game-cell-exiting')).toBeNull();
});

it('drops the still when the same game is picked again, leaving only its live cover', () => {
  const view = render(grid('a'));
  view.rerender(grid('b'));
  view.rerender(grid('a'));

  const panel = view.container.querySelector('[data-game-id="a"] .game-cell-spotlight')!;
  expect(panel.querySelectorAll('img')).toHaveLength(1);
});

it('holds a playing trailer\u2019s frame over the cover, so switching does not cut back to the poster', () => {
  const video = document.createElement('video');
  vi.spyOn(trailers, 'playedTrailer').mockReturnValue(video);
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
  const layer = document.createElement('div');
  layer.innerHTML = '<span data-cover-slot></span>';

  holdCoverStill(layer, document.createElement('span'), '/a.mp4');

  expect(layer.querySelector('[data-cover-still] canvas')).toHaveClass('game-cover-image', 'is-held');
  expect(drawImage).toHaveBeenCalledWith(video, 0, 0);
});
