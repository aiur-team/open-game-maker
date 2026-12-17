import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GameCell } from './GameCell';
import type { GameSummary } from './types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the automatic spotlight open with its cover until trailer playback is requested', () => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const game = { id: 'g', title: 'Game', createdAt: '', ownerId: '', repo: null, trailerUrl: '/trailer.mp4' };
  const spotlight = (
    <section>
      <h2>Game</h2>
      <span data-cover-slot />
    </section>
  );
  const props = { game, selected: true, tile: null, spotlight };
  const view = render(<GameCell {...props} playTrailer={false} />);
  try {
    act(() => vi.runOnlyPendingTimers());
    expect(view.getByRole('heading', { name: 'Game' })).toBeVisible();
    expect(view.container.querySelector('video')).toBeNull();
    expect(play).not.toHaveBeenCalled();

    view.rerender(<GameCell {...props} playTrailer />);
    act(() => vi.runOnlyPendingTimers());
    expect(view.container.querySelector('video')).toHaveAttribute('src', '/trailer.mp4');
    expect(play).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    act(() => vi.runOnlyPendingTimers());
    vi.useRealTimers();
  }
});

it('keeps the settled spotlight size when a render occurs during expansion', () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 150 } as DOMRect);
  const game = { id: 'g', title: 'Game', createdAt: '', ownerId: '', repo: null } as GameSummary;
  const tile = (
    <button>
      <span data-cover-slot />
    </button>
  );
  const spotlight = (
    <section>
      <span data-cover-slot />
    </section>
  );
  const view = render(<GameCell game={game} selected tile={tile} spotlight={spotlight} />);
  view.rerender(<GameCell game={game} selected tile={tile} spotlight={spotlight} />);
  view.rerender(<GameCell game={game} selected={false} tile={tile} spotlight={null} />);
  const exiting = view.container.querySelector<HTMLElement>('.game-cell-exiting');
  expect(exiting?.style.width).toBe('800px');
  expect(exiting?.style.height).toBe('600px');
});

it('keeps the returning cover flat until its glide finishes when switching portrait games', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const game = { id: 'g', title: 'Game', createdAt: '', ownerId: '', repo: null } as GameSummary;
  const tile = (
    <button>
      <span data-cover-slot />
    </button>
  );
  const spotlight = (
    <section>
      <span data-cover-slot />
    </section>
  );
  const view = render(<GameCell game={game} selected tile={tile} spotlight={spotlight} />);
  const host = view.container.querySelector<HTMLElement>('.game-cover-host')!;
  const wrapper = view.container.querySelector('.game-cell-tile')!;
  vi.spyOn(wrapper, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
  let finish!: (animation: Animation) => void;
  const finished = new Promise<Animation>((resolve) => {
    finish = resolve;
  });
  const glide = { finished } as Animation;
  host.getAnimations = () => [glide];

  view.rerender(<GameCell game={game} selected={false} openId="other" tile={tile} spotlight={null} />);
  expect(view.container.querySelector('.game-cell-exiting')).toBeNull();
  expect(wrapper).not.toHaveAttribute('data-scroll-parallax');

  await act(async () => finish(glide));
  expect(wrapper).toHaveAttribute('data-scroll-parallax');
  expect(wrapper).toHaveAttribute('data-parallax-resuming');
});
