import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GamesBackdrop } from './GamesBackdrop';

type FakeAnimation = {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
};

let animations: FakeAnimation[];
let motion: {
  matches: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};
let hidden: boolean;
const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
const animate = vi.fn<(frames: Keyframe[], timing: KeyframeAnimationOptions) => Animation>(() => {
  const animation = { play: vi.fn(), pause: vi.fn(), cancel: vi.fn(), onfinish: null };
  animations.push(animation);
  return animation as unknown as Animation;
});

beforeEach(() => {
  animations = [];
  hidden = false;
  animate.mockClear();
  motion = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', () => motion);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
});

afterEach(() => {
  cleanup();
  if (originalAnimate) Object.defineProperty(Element.prototype, 'animate', originalAnimate);
  else Reflect.deleteProperty(Element.prototype, 'animate');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('uses three layers and pauses for an open game, hidden document, or reduced motion', async () => {
  const removeListener = vi.spyOn(document, 'removeEventListener');
  const view = render(
    <MemoryRouter initialEntries={['/all']}>
      <GamesBackdrop />
      <div className="games-screen" data-testid="games-screen" />
    </MemoryRouter>,
  );
  expect(view.container.querySelectorAll('.games-backdrop span')).toHaveLength(3);
  expect(animations).toHaveLength(3);
  const first = animations[0]!;
  const played = first.play.mock.calls.length;

  hidden = true;
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(animations.every((animation) => animation.pause.mock.calls.length > 0)).toBe(true);
  expect(first.play).toHaveBeenCalledTimes(played);
  hidden = false;
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(first.play).toHaveBeenCalledTimes(played + 1);

  const gameScreen = screen.getByTestId('games-screen');
  act(() => gameScreen.classList.add('is-open'));
  await waitFor(() => expect(view.container.querySelector('.games-backdrop')).toHaveAttribute('data-paused', 'true'));
  const pausedPlayCount = first.play.mock.calls.length;

  motion.matches = true;
  const onMotionChange = motion.addEventListener.mock.calls[0]![1] as () => void;
  act(onMotionChange);
  act(() => gameScreen.classList.remove('is-open'));
  await waitFor(() => expect(view.container.querySelector('.games-backdrop')).toHaveAttribute('data-paused', 'true'));
  expect(first.play).toHaveBeenCalledTimes(pausedPlayCount);
  motion.matches = false;
  act(onMotionChange);
  expect(first.play).toHaveBeenCalledTimes(pausedPlayCount + 1);

  view.unmount();
  expect(animations.every((animation) => animation.cancel.mock.calls.length > 0)).toBe(true);
  expect(motion.removeEventListener).toHaveBeenCalled();
  expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});

it('keeps moving when a spotlight URL does not resolve to an open game', () => {
  const view = render(
    <MemoryRouter initialEntries={['/all?spotlight=missing']}>
      <GamesBackdrop />
      <div className="games-screen" />
    </MemoryRouter>,
  );
  expect(view.container.querySelector('.games-backdrop')).toHaveAttribute('data-paused', 'false');
  expect(animations.every((animation) => animation.play.mock.calls.length > 0)).toBe(true);
});

it('continues each drift from its last position instead of repeating a fixed loop', () => {
  const view = render(
    <MemoryRouter>
      <GamesBackdrop />
    </MemoryRouter>,
  );
  const firstFrames = animate.mock.calls[0]![0];
  act(() => animations[0]!.onfinish?.());
  expect(animate).toHaveBeenCalledTimes(4);
  expect(animate.mock.calls[3]![0][0]).toEqual(firstFrames[1]);
  view.unmount();
  expect(animations[3]!.cancel).toHaveBeenCalled();
});

it('keeps the current frame when the held list remounts during editor entry', () => {
  const held = { transform: 'matrix(1, 0, 0, 1, 5, 6)', filter: 'hue-rotate(10deg)' };
  vi.spyOn(window, 'getComputedStyle').mockReturnValue(held as CSSStyleDeclaration);
  const first = render(<GamesBackdrop />);
  first.unmount();
  render(<GamesBackdrop />);
  expect(animate.mock.calls[3]![0][0]).toEqual(held);
});

it('starts still when reduced motion is already enabled', () => {
  motion.matches = true;
  const view = render(<GamesBackdrop />);
  expect(view.container.querySelector('.games-backdrop')).toHaveAttribute('data-paused', 'true');
  expect(animations.every((animation) => animation.pause.mock.calls.length > 0)).toBe(true);
  expect(animations.every((animation) => animation.play.mock.calls.length === 0)).toBe(true);
});

it('stays paused during the held editor transition even if the selected game disappears', () => {
  const view = render(<GamesBackdrop paused />);
  expect(view.container.querySelector('.games-backdrop')).toHaveAttribute('data-paused', 'true');
  expect(animations.every((animation) => animation.play.mock.calls.length === 0)).toBe(true);
});
