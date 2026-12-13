import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GlassScrollParallax } from './GlassScrollParallax';
import { refreshScrollParallaxDuring } from './scroll-parallax';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('batches cards, settles at the viewport centre, and disables motion when requested', () => {
  let nextFrame: FrameRequestCallback | undefined;
  let change: (() => void) | undefined;
  const media = {
    matches: false,
    addEventListener: vi.fn((_name: string, callback: () => void) => {
      change = callback;
    }),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('matchMedia', () => media);
  const requestFrame = vi.fn((callback: FrameRequestCallback) => {
    nextFrame = callback;
    return 1;
  });
  const runFrame = () => {
    const callback = nextFrame;
    nextFrame = undefined;
    expect(callback).toBeDefined();
    callback!(0);
  };
  vi.stubGlobal('requestAnimationFrame', requestFrame);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const { container, unmount } = render(
    <>
      <GlassScrollParallax />
      <GlassScrollParallax />
    </>,
  );
  const [first, second] = [...container.children] as HTMLElement[];
  first!.getBoundingClientRect = () => ({ top: 0, height: window.innerHeight }) as DOMRect;
  second!.getBoundingClientRect = () => ({ top: window.innerHeight, height: 100 }) as DOMRect;
  Object.defineProperty(second, 'offsetHeight', { value: 100 });
  expect(requestFrame).toHaveBeenCalledTimes(1);
  runFrame();
  expect(first!.style.getPropertyValue('--scroll-tilt')).toBe('0.00deg');
  expect(second!.style.getPropertyValue('--scroll-tilt')).toBe('-3.00deg');
  expect(second!.style.getPropertyValue('--scroll-art-shift')).toBe('2.00px');
  second!.getBoundingClientRect = () => ({ top: 0, height: window.innerHeight }) as DOMRect;
  window.dispatchEvent(new Event('scroll'));
  runFrame();
  expect(second!.style.getPropertyValue('--scroll-tilt')).toBe('0.00deg');
  expect(second!.style.getPropertyValue('--scroll-art-scale')).toBe('1.000');
  second!.getBoundingClientRect = () => ({ top: window.innerHeight, height: 100 }) as DOMRect;
  media.matches = true;
  change!();
  runFrame();
  expect(second!.style.getPropertyValue('--scroll-tilt')).toBe('0.00deg');
  expect(media.addEventListener).toHaveBeenCalledTimes(1);
  unmount();
  expect(media.removeEventListener).toHaveBeenCalledTimes(1);
});

it('centres the tilt in the visible viewport as a zoomed page pans and resizes', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const height = window.innerHeight;
  const viewport = Object.assign(new EventTarget(), { height: height / 2, offsetTop: height / 8 });
  vi.stubGlobal('visualViewport', viewport);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  const runFrame = () => {
    expect(frames).toHaveLength(1);
    frames.shift()!(0);
  };
  const { container } = render(<GlassScrollParallax />);
  const card = container.firstElementChild as HTMLElement;
  card.getBoundingClientRect = () => new DOMRect(0, height / 4, 300, height / 4);
  runFrame();
  expect(card.style.getPropertyValue('--scroll-tilt')).toBe('0.00deg');

  viewport.offsetTop = height / 4;
  viewport.dispatchEvent(new Event('scroll'));
  runFrame();
  expect(card.style.getPropertyValue('--scroll-tilt')).toBe('1.50deg');

  viewport.height = height / 4;
  viewport.dispatchEvent(new Event('resize'));
  runFrame();
  expect(card.style.getPropertyValue('--scroll-tilt')).toBe('0.00deg');
});

it('updates tilt and keeps art inside the frame throughout a scaled layout glide', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const runFrame = () => {
    expect(frames).toHaveLength(1);
    frames.shift()!(0);
  };
  const { container } = render(<GlassScrollParallax />);
  const card = container.firstElementChild as HTMLElement;
  Object.defineProperty(card, 'offsetHeight', { value: 100 });
  const halfHeight = window.innerHeight / 2;
  let center = halfHeight / 2;
  let measuredHeight = 100;
  card.getBoundingClientRect = () => new DOMRect(0, center - measuredHeight / 2, 300, measuredHeight);
  runFrame();
  expect(card.style.getPropertyValue('--scroll-tilt')).toBe('1.50deg');

  let finish!: (value: Animation) => void;
  const animation = {} as Animation;
  const finished = new Promise<Animation>((resolve) => {
    finish = resolve;
  });
  refreshScrollParallaxDuring([{ finished }]);
  measuredHeight = 200;
  runFrame();
  expect(card.style.getPropertyValue('--scroll-art-shift')).toBe('-1.00px');
  center = halfHeight;
  runFrame();
  expect(card.style.getPropertyValue('--scroll-tilt')).toBe('0.00deg');

  center = halfHeight * 1.5;
  measuredHeight = 100;
  finish(animation);
  await finished;
  await Promise.resolve();
  runFrame();
  expect(card.style.getPropertyValue('--scroll-tilt')).toBe('-1.50deg');
  expect(frames).toHaveLength(0);
});

it('clears the resume animation after the returning card settles', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const tile = <div data-parallax-card />;
  const { container, rerender } = render(<GlassScrollParallax enabled={false}>{tile}</GlassScrollParallax>);
  const card = container.firstElementChild!;
  vi.spyOn(card, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
  rerender(<GlassScrollParallax>{tile}</GlassScrollParallax>);
  expect(card).toHaveAttribute('data-parallax-resuming');

  const end = new Event('animationend', { bubbles: true });
  Object.defineProperty(end, 'animationName', { value: 'ogm-parallax-resume-tilt' });
  card.firstElementChild!.dispatchEvent(end);
  expect(card).not.toHaveAttribute('data-parallax-resuming');
});

it('does not queue a return animation for a card hidden by the layout', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const tile = <div data-parallax-card />;
  const { container, rerender } = render(<GlassScrollParallax enabled={false}>{tile}</GlassScrollParallax>);
  const card = container.firstElementChild!;
  expect(card.getClientRects()).toHaveLength(0);

  rerender(<GlassScrollParallax>{tile}</GlassScrollParallax>);

  expect(card).toHaveAttribute('data-scroll-parallax');
  expect(card).not.toHaveAttribute('data-parallax-resuming');
});
