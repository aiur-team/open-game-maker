import { browserGamepads } from './gamepad-internals.js';
import type { StandardPad } from './input-profile.js';

export type Pads = readonly (StandardPad | null)[];
type Listener = (pads: Pads, at: number) => void;
export type PadReaderOptions = {
  getGamepads?: (() => Pads) | undefined;
  raf?: ((callback: FrameRequestCallback) => number) | undefined;
  cancelRaf?: ((handle: number) => void) | undefined;
};

/** Shorter than any press by hand. */
export const BETWEEN_FRAMES_MS = 16;
const STICK_PRESS = 0.5;

/** What counts as a press: each button, and each stick pushed past halfway. */
const pressesOf = (pads: Pads): string =>
  pads
    .map((pad) => {
      if (!pad) return '';
      const buttons = pad.buttons.map((button) => (button.pressed ? 1 : 0)).join('');
      const sticks = pad.axes.map((axis) => (Math.abs(axis) > STICK_PRESS ? Math.sign(axis) : 0)).join();
      return `${pad.index}:${pad.id}:${buttons}:${sticks}`;
    })
    .join('|');

/**
 * Reads the controllers for everyone in the window. The browser only tells what is held right now, so a press that
 * starts and ends between two drawn frames has to be read between them (#4866). Each frame hands out one reading;
 * between frames a reading is handed out only when a press began or ended, so each edge arrives once.
 */
export class PadReader {
  private readonly listeners = new Set<Listener>();
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly getGamepads: () => Pads;
  private frame: number | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private presses = '';

  constructor(
    private readonly view: Window,
    options: PadReaderOptions = {},
  ) {
    this.getGamepads = options.getGamepads ?? (() => browserGamepads(view));
    this.raf = options.raf ?? ((callback) => view.requestAnimationFrame(callback));
    this.cancelRaf = options.cancelRaf ?? ((handle) => view.cancelAnimationFrame(handle));
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    if (this.frame === undefined) this.start();
    return () => {
      if (this.listeners.delete(listener) && this.listeners.size === 0) this.stop();
    };
  }

  private start(): void {
    this.frame = this.raf(this.onDrawnFrame);
    this.view.document.addEventListener('visibilitychange', this.onVisibility);
    this.view.addEventListener('gamepadconnected', this.betweenFrames);
  }

  private stop(): void {
    if (this.frame !== undefined) this.cancelRaf(this.frame);
    this.frame = undefined;
    this.watchBetweenFrames(false);
    this.view.document.removeEventListener('visibilitychange', this.onVisibility);
    this.view.removeEventListener('gamepadconnected', this.betweenFrames);
  }

  private readonly onDrawnFrame = (at: number): void => {
    const current = this.frame;
    try {
      this.handOut(this.getGamepads(), at);
    } finally {
      if (current !== undefined && this.frame === current) this.frame = this.raf(this.onDrawnFrame);
    }
  };

  private readonly betweenFrames = (): void => {
    if (this.view.document.visibilityState === 'hidden') return;
    const pads = this.getGamepads();
    if (pressesOf(pads) !== this.presses) this.handOut(pads, performance.now());
  };

  private readonly onVisibility = (): void => {
    if (this.view.document.visibilityState === 'hidden') this.watchBetweenFrames(false);
  };

  private handOut(pads: Pads, at: number): void {
    this.presses = pressesOf(pads);
    this.watchBetweenFrames(pads.some(Boolean) && this.view.document.visibilityState !== 'hidden');
    for (const listener of [...this.listeners]) if (this.listeners.has(listener)) listener(pads, at);
  }

  /** The timer costs battery, so it runs only while a controller is there and the page is seen. */
  private watchBetweenFrames(on: boolean): void {
    if (on === (this.timer !== undefined)) return;
    if (on) this.timer = setInterval(this.betweenFrames, BETWEEN_FRAMES_MS);
    else {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}

const readers = new WeakMap<Window, PadReader>();

/** The window's one reader: the menus and the running game see the same reading, in the order they subscribed. */
export function padReader(view: Window): PadReader {
  const reader = readers.get(view) ?? new PadReader(view);
  readers.set(view, reader);
  return reader;
}
