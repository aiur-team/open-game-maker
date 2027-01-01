import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { ViewportTracker } from './viewport.js';

describe('ViewportTracker', () => {
  it('sends the container size and safe-area probe insets', () => {
    const container = document.createElement('div');
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    const send = vi.fn();
    const tracker = new ViewportTracker({
      container,
      send,
      raf: (callback) => {
        callback(0);
        return 1;
      },
      observe: () => () => undefined,
      readStyle: () => ({ paddingTop: '44px', paddingRight: '0px', paddingBottom: '34px', paddingLeft: '0px' }),
      dpr: () => 2,
    });
    tracker.sendNow();
    expect(send).toHaveBeenLastCalledWith({
      w: 800,
      h: 600,
      dpr: 2,
      orientation: 'landscape',
      safe: { top: 44, right: 0, bottom: 34, left: 0 },
    });
    tracker.dispose();
  });

  it('counts what the page lays over the game as unsafe, and tells the game when that changes', () => {
    let frame: FrameRequestCallback = () => undefined;
    const observed = new Map<Element, ResizeObserverOptions | undefined>();
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = (element: Element, options?: ResizeObserverOptions) => observed.set(element, options);
        disconnect = vi.fn();
      },
    );
    const container = document.createElement('div');
    const send = vi.fn();
    let paddingTop = '0px';
    const tracker = new ViewportTracker({
      container,
      send,
      raf: (callback) => {
        frame = callback;
        return 1;
      },
      readStyle: () => ({ paddingTop, paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px' }),
    });
    const probe = container.firstElementChild as HTMLElement;
    expect(probe.style.paddingTop).toContain('var(--game-cover-top, 0px)');
    expect(probe.style.paddingBottom).toContain('var(--game-cover-bottom, 0px)');
    expect(observed.get(probe)).toEqual({ box: 'border-box' });
    frame(0);
    paddingTop = '72px';
    resized();
    frame(0);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ safe: { top: 72, right: 0, bottom: 0, left: 0 } }));
    tracker.dispose();
    vi.unstubAllGlobals();
  });
});

it("keeps the game's size while a phone's keyboard serves the host's own field (#3833)", () => {
  const container = document.createElement('div');
  const size = { width: 390, height: 844 };
  vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => size as DOMRect);
  const screen = Object.assign(new EventTarget(), size);
  let resized: () => void = () => undefined;
  let paint: FrameRequestCallback | undefined;
  const send = vi.fn();
  const tracker = new ViewportTracker({
    container,
    send,
    raf: (callback) => {
      paint = callback;
      return 1;
    },
    observe: (_, callback) => {
      resized = callback;
      return () => undefined;
    },
    readStyle: () => ({ paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px' }),
    dpr: () => 2,
    visualViewport: screen as unknown as VisualViewport,
  });
  onTestFinished(() => tracker.dispose());
  const heights = () => {
    paint?.(0);
    paint = undefined;
    return send.mock.calls.map(([sent]) => sent.h);
  };
  const show = (height: number) => {
    Object.assign(screen, { height }).dispatchEvent(new Event('resize'));
    return heights();
  };
  const turn = (width: number, height: number) => {
    Object.assign(size, { width, height });
    resized();
    return heights();
  };
  expect(heights()).toEqual([844]);

  tracker.hold(true);
  expect(show(500)).toEqual([844]);
  /* A turned phone still counts, whatever its keyboard covers. */
  expect(turn(844, 390)).toEqual([844, 390]);
  expect(turn(390, 844)).toEqual([844, 390, 844]);

  /* The keyboard is still there when the host's field closes and the next one opens, and goes in steps. */
  tracker.hold(false);
  tracker.hold(true);
  tracker.hold(false);
  expect(show(700)).toEqual([844, 390, 844]);
  expect(show(844)).toEqual([844, 390, 844, 844]);
  /* A keyboard for a field of the game's own changes its size again. */
  expect(show(500).at(-1)).toBe(500);

  /* It goes while the host's field is open: the game hears of that at the end. */
  tracker.hold(true);
  expect(show(844).at(-1)).toBe(500);
  tracker.hold(false);
  expect(heights().at(-1)).toBe(844);
  expect(show(600).at(-1)).toBe(600);

  /* Turned while the host's field was open: the lower screen is the whole one now. */
  expect(show(844).at(-1)).toBe(844);
  tracker.hold(true);
  turn(844, 390);
  show(150);
  tracker.hold(false);
  expect(show(390).at(-1)).toBe(390);
  expect(show(200).at(-1)).toBe(200);
});

it('keeps the full frame height when visualViewport omits safe-area insets on an installed phone app', () => {
  const container = document.createElement('div');
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 469,
    bottom: 667,
    width: 469,
    height: 667,
    toJSON: () => ({}),
  });
  const visual = Object.assign(new EventTarget(), { width: 469, height: 609 });
  const send = vi.fn();
  let paint: FrameRequestCallback | undefined;
  const tracker = new ViewportTracker({
    container,
    send,
    raf: (callback) => {
      paint = callback;
      return 1;
    },
    observe: () => () => undefined,
    readStyle: () => ({ paddingTop: '59px', paddingRight: '0px', paddingBottom: '34px', paddingLeft: '0px' }),
    dpr: () => 3,
    visualViewport: visual as unknown as VisualViewport,
  });
  onTestFinished(() => tracker.dispose());
  const flush = () => {
    paint?.(0);
    paint = undefined;
  };

  flush();
  expect(send).toHaveBeenLastCalledWith({
    w: 469,
    h: 667,
    dpr: 3,
    orientation: 'portrait',
    safe: { top: 59, right: 0, bottom: 34, left: 0 },
  });

  // A soft keyboard shrinks visualViewport by more than the safe-area insets and still resizes the game.
  visual.height = 500;
  visual.dispatchEvent(new Event('resize'));
  flush();
  expect(send).toHaveBeenLastCalledWith({
    w: 469,
    h: 500,
    dpr: 3,
    orientation: 'portrait',
    safe: { top: 59, right: 0, bottom: 34, left: 0 },
  });
});

// Its page is 59 points short, as it is upright, but sideways that inset is at the sides and not at the top.
it('keeps the full frame height of an installed app on a phone that lies sideways', () => {
  const container = document.createElement('div');
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({ width: 932, height: 430 } as DOMRect);
  const visual = Object.assign(new EventTarget(), { width: 932, height: 371 });
  const send = vi.fn();
  const tracker = new ViewportTracker({
    container,
    send,
    raf: () => 1,
    observe: () => () => undefined,
    readStyle: () => ({ paddingTop: '0px', paddingRight: '59px', paddingBottom: '21px', paddingLeft: '59px' }),
    visualViewport: visual as unknown as VisualViewport,
  });
  onTestFinished(() => tracker.dispose());
  tracker.sendNow();
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ w: 932, h: 430 }));

  // The keyboard is taller than any inset.
  visual.height = 200;
  tracker.sendNow();
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ h: 200 }));
});

// An iPad from the home screen: 744 points high sideways, with a page of 712 after the keyboard has gone.
it('hears of the next keyboard after its own field closed over a page that is short by the status bar', () => {
  const container = document.createElement('div');
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({ width: 1133, height: 744 } as DOMRect);
  const visual = Object.assign(new EventTarget(), { width: 1133, height: 744 });
  const send = vi.fn();
  const tracker = new ViewportTracker({
    container,
    send,
    raf: (callback) => {
      callback(0);
      return undefined as unknown as number;
    },
    observe: () => () => undefined,
    readStyle: () => ({ paddingTop: '32px', paddingRight: '0px', paddingBottom: '20px', paddingLeft: '0px' }),
    visualViewport: visual as unknown as VisualViewport,
  });
  onTestFinished(() => tracker.dispose());
  const show = (height: number) => Object.assign(visual, { height }).dispatchEvent(new Event('resize'));
  tracker.hold(true);
  show(400);
  tracker.hold(false);
  show(712);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ h: 744 }));
  // A field of the game's own.
  show(400);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ h: 400 }));
});

it('tells the game the room the editor leaves its HUD, and only while there is some (#5174)', () => {
  const container = document.createElement('div');
  const send = vi.fn();
  let room: Record<string, string> = {};
  const tracker = new ViewportTracker({
    container,
    send,
    raf: (callback) => {
      callback(0);
      return 1;
    },
    observe: () => () => undefined,
    readStyle: (element) => ({
      paddingTop: element === container.lastElementChild ? (room['--game-hud-top'] ?? '0px') : '72px',
      paddingRight: element === container.lastElementChild ? (room['--game-hud-right'] ?? '0px') : '0px',
      paddingBottom: '0px',
      paddingLeft: element === container.lastElementChild ? (room['--game-hud-left'] ?? '0px') : '0px',
      getPropertyValue: (name: string) => room[name] ?? '',
    }),
  });
  const hudProbe = container.lastElementChild as HTMLElement;
  expect(hudProbe.style.paddingTop).toBe('var(--game-hud-top, 0px)');
  expect(send.mock.lastCall![0]).not.toHaveProperty('hud');
  room = { '--game-hud-top': '135px', '--game-hud-left': '64px', '--game-hud-right': '416px' };
  tracker.sendNow();
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      safe: { top: 72, right: 0, bottom: 0, left: 0 },
      hud: { top: 135, right: 416, bottom: 0, left: 64 },
    }),
  );
  tracker.dispose();
  expect(container.children).toHaveLength(0);
});
