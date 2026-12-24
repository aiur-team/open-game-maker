import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeFullscreenTrailer, GlassTrailer } from './index';

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

function makeVideo(width = 1280, height = 720, time = 4.25, duration = 20): HTMLVideoElement {
  const video = document.createElement('video');
  video.src = '/trailer.mp4';
  video.loop = true;
  video.muted = false;
  video.volume = 0.7;
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: width });
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: height });
  Object.defineProperty(video, 'duration', { configurable: true, value: duration });
  let current = time;
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => current,
    set: (next: number) => {
      current = next;
    },
  });
  let isPaused = false;
  Object.defineProperty(video, 'paused', {
    configurable: true,
    get: () => isPaused,
  });
  vi.spyOn(video, 'play').mockImplementation(() => {
    isPaused = false;
    video.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(video, 'pause').mockImplementation(() => {
    isPaused = true;
    video.dispatchEvent(new Event('pause'));
  });
  return video;
}

beforeEach(() => {
  setViewport(1280, 720);
  window.history.replaceState({ page: 'games' }, '', '/all?spotlight=g_1');
});

afterEach(() => {
  closeFullscreenTrailer();
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

it('renders a round icon-only Full screen glass button and moves the same video element without restarting', () => {
  const video = makeVideo(1280, 720, 6.5, 30);
  const { container } = render(<GlassTrailer video={video} label="Demo trailer" hostClassName="game-trailer" />);

  const button = screen.getByRole('button', { name: 'Full screen' });
  expect(button).toHaveClass('ogm-glass-orb');
  expect(button).toHaveTextContent('');
  expect(container.querySelector('video')).toBe(video);

  fireEvent.click(button);

  const dialog = screen.getByRole('dialog', { name: 'Demo trailer full screen' });
  expect(dialog.querySelector('video')).toBe(video);
  expect(container.querySelector('video')).toBeNull();
  expect(video.currentTime).toBe(6.5);
  expect(video.muted).toBe(false);
  expect(video.volume).toBe(0.7);
  expect(video.play).not.toHaveBeenCalled();

  // Tap reveals controls, then Close returns the same element and sound state to the page.
  fireEvent.click(dialog.querySelector('.ogm-trailer-fs-stage')!);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(container.querySelector('.game-trailer video')).toBe(video);
  expect(video.currentTime).toBe(6.5);
  expect(video.muted).toBe(false);
  expect(video.volume).toBe(0.7);
  expect(video.paused).toBe(false);
});

it('toggles controls on tap, pauses and resumes, scrubs progress, and closes from the same button', () => {
  const video = makeVideo(1280, 720, 5, 20);
  render(<GlassTrailer video={video} label="Demo trailer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));

  const dialog = screen.getByRole('dialog', { name: 'Demo trailer full screen' });
  expect(dialog).toHaveAttribute('data-controls', 'hidden');

  const stage = dialog.querySelector('.ogm-trailer-fs-stage')!;
  fireEvent.click(stage);
  expect(dialog).toHaveAttribute('data-controls', 'visible');

  const pauseButton = within(dialog).getByRole('button', { name: 'Pause' });
  fireEvent.click(pauseButton);
  expect(video.pause).toHaveBeenCalledOnce();
  expect(within(dialog).getByRole('button', { name: 'Play' })).toBeInTheDocument();

  const slider = within(dialog).getByRole('slider', { name: 'Trailer progress' });
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 200,
    height: 36,
    right: 200,
    bottom: 36,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  fireEvent.pointerDown(slider, { pointerId: 1, clientX: 150, clientY: 18 });
  expect(video.currentTime).toBeCloseTo(15, 3);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Play' }));
  expect(video.play).toHaveBeenCalledOnce();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Full screen' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(video.currentTime).toBeCloseTo(15, 3);
});

it('rotates wide trailers on upright phones including 469x667, and stays unrotated sideways including 867x669', () => {
  const cases: Array<[number, number, string]> = [
    [390, 844, 'true'],
    [469, 667, 'true'],
    [844, 390, 'false'],
    [867, 669, 'false'],
  ];
  for (const [width, height, expected] of cases) {
    setViewport(width, height);
    const video = makeVideo(1280, 720, 2, 10);
    const view = render(<GlassTrailer video={video} label="Demo trailer" />);
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    const dialog = screen.getByRole('dialog', { name: 'Demo trailer full screen' });
    expect(dialog, `${width}x${height}`).toHaveAttribute('data-rotated', expected);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    view.unmount();
  }
});

it('does not rotate a portrait video on an upright phone', () => {
  setViewport(390, 844);
  const video = makeVideo(720, 1280, 1, 10);
  render(<GlassTrailer video={video} label="Vertical trailer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  expect(screen.getByRole('dialog', { name: 'Vertical trailer full screen' })).toHaveAttribute('data-rotated', 'false');
});

it('closes on swipe down both upright and sideways', () => {
  setViewport(867, 669);
  const video = makeVideo(1280, 720, 3, 12);
  render(<GlassTrailer video={video} label="Demo trailer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  const stage = screen.getByRole('dialog').querySelector('.ogm-trailer-fs-stage')!;
  fireEvent.pointerDown(stage, { pointerId: 1, clientX: 200, clientY: 100 });
  fireEvent.pointerMove(stage, { pointerId: 1, clientX: 204, clientY: 200 });
  fireEvent.pointerUp(stage, { pointerId: 1, clientX: 204, clientY: 200 });
  expect(screen.queryByRole('dialog')).toBeNull();

  setViewport(469, 667);
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  const rotatedStage = screen.getByRole('dialog').querySelector('.ogm-trailer-fs-stage')!;
  fireEvent.pointerDown(rotatedStage, { pointerId: 2, clientX: 300, clientY: 200 });
  fireEvent.pointerMove(rotatedStage, { pointerId: 2, clientX: 210, clientY: 202 });
  fireEvent.pointerUp(rotatedStage, { pointerId: 2, clientX: 210, clientY: 202 });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes on browser Back while keeping the page and continuing the trailer', () => {
  const video = makeVideo(1280, 720, 7.2, 20);
  const { container } = render(<GlassTrailer video={video} label="Demo trailer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();

  act(() => {
    window.history.replaceState({ page: 'games' }, '', '/all?spotlight=g_1');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(container.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(7.2);
});

it('closes cleanly when the screen turns, the app backgrounds, or a game starts', () => {
  setViewport(469, 667);
  const video = makeVideo(1280, 720, 3.5, 15);
  render(<GlassTrailer video={video} label="Demo trailer" />);

  // Resize within portrait does not close; turning to landscape closes cleanly.
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  act(() => {
    setViewport(469, 700);
    window.dispatchEvent(new Event('resize'));
  });
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  act(() => {
    setViewport(667, 469);
    window.dispatchEvent(new Event('resize'));
  });
  expect(screen.queryByRole('dialog')).toBeNull();

  // App going to background closes cleanly.
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  act(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(screen.queryByRole('dialog')).toBeNull();

  // Starting a game closes cleanly.
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  act(() => closeFullscreenTrailer());
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('manages its own video element for src-based callers such as review cards', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const { container } = render(<GlassTrailer src="/review-clip.mp4" label="Option A" autoPlay loop controls />);

  const video = screen.getByLabelText('Option A', { selector: 'video' }) as HTMLVideoElement;
  expect(video).toHaveAttribute('src', '/review-clip.mp4');
  expect(video.loop).toBe(true);
  expect(video.autoplay).toBe(true);
  expect(video.controls).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  const dialog = screen.getByRole('dialog', { name: 'Option A full screen' });
  expect(dialog.querySelector('video')).toBe(video);
  expect(video.controls).toBe(false);

  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(container.querySelector('video')).toBe(video);
  expect(video.controls).toBe(true);
});
