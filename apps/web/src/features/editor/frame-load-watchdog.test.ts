import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { mountGameFrame, type GameFrameState } from './frame';

const manifest = { id: 'game', inputs: { actions: {} } } as unknown as GameManifest;
const progress = (loaded: number) => ({ phase: 'boot' as const, loaded, total: 100, cachedBytes: 0 });
const loaded = { ms: 1, fetchedBytes: 1, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false };
let visibility: DocumentVisibilityState = 'visible';
let online = true;

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  online = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount() {
  let options!: GameFrameOptions;
  const listeners = new Map<string, (payload: unknown) => void>();
  const states: GameFrameState[] = [];
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    onState: (state) => states.push(state),
    onRoomMessage: vi.fn(),
    create: (given) => {
      options = given;
      return {
        bridge: { dropped: 0 },
        on: ((type: string, callback: (payload: unknown) => void) => {
          listeners.set(type, callback);
          return () => listeners.delete(type);
        }) as never,
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: vi.fn(),
        dispose: vi.fn(),
      };
    },
  });
  /** Room traffic: a sign of life that is not load progress, as a stuck frame can still send. */
  const chatter = () => listeners.get('net.ready')!({ ready: false });
  return { controller, options, states, chatter, shown: () => states.at(-1) ?? controller.state() };
}

/** Moves the clock on while the frame keeps sending room traffic every 2 s. */
function chatterFor(ms: number, chatter: () => void) {
  for (let at = 0; at < ms; at += 2_000) {
    vi.advanceTimersByTime(Math.min(2_000, ms - at));
    chatter();
  }
}

it('gives up on a load with no progress for 20 s, although the frame keeps sending other messages', () => {
  const { options, shown, chatter } = mount();
  options.onLoad?.({ t: 'load.progress', payload: progress(10) });
  chatterFor(19_998, chatter);
  vi.advanceTimersByTime(1);
  expect(shown().bridgeState).not.toBe('error');
  vi.advanceTimersByTime(1);
  expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: 'load-no-progress' });
  // Room traffic does not take it back, as it does a stall guessed from silence.
  chatterFor(60_000, chatter);
  expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: 'load-no-progress' });
});

it('gives up on a frame that never gets ready, 20 s after it opened', () => {
  const { shown, chatter } = mount();
  chatterFor(19_998, chatter);
  vi.advanceTimersByTime(1);
  expect(shown().bridgeState).toBe('connecting');
  vi.advanceTimersByTime(1);
  expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: 'load-no-progress' });
});

it('never restarts a slow load that reports progress every 5 s, only one that then stops', () => {
  const { options, shown, chatter } = mount();
  options.onReady?.(manifest, []);
  for (let second = 5; second <= 60; second += 5) {
    chatterFor(5_000, chatter);
    options.onLoad?.({ t: 'load.progress', payload: progress(second) });
  }
  expect(shown().bridgeState).toBe('ready');
  // After the files, shaders may compile silently for longer than 20 s.
  options.onLoad?.({ t: 'load.done', payload: loaded });
  chatterFor(50_000, chatter);
  options.onLoad?.({ t: 'load.frame', payload: {} });
  chatterFor(5 * 60_000, chatter);
  expect(shown()).toMatchObject({ bridgeState: 'ready', firstFrame: true });
  // The same load stopping halfway is caught, whatever the frame still says.
  const stopped = mount();
  stopped.options.onLoad?.({ t: 'load.progress', payload: progress(60) });
  chatterFor(20_000, stopped.chatter);
  expect(stopped.shown()).toMatchObject({ bridgeState: 'error', errorCode: 'load-no-progress' });
});

const hide = (hidden: boolean) => {
  visibility = hidden ? 'hidden' : 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
};
const disconnect = (offline: boolean) => {
  online = !offline;
  window.dispatchEvent(new Event(offline ? 'offline' : 'online'));
};

it.each([
  ['hidden', (on: boolean) => hide(on)],
  ['offline', (on: boolean) => disconnect(on)],
  ['asking the player for text', (on: boolean, options: GameFrameOptions) => options.onTextEntryChange?.(on)],
])('stops the clock while the page is %s, then gives it the full 20 s again', (_name, away) => {
  // The frame keeps talking, so only this watchdog could end the load.
  const { options, shown, chatter } = mount();
  options.onLoad?.({ t: 'load.progress', payload: progress(10) });
  chatterFor(15_000, chatter);
  away(true, options);
  chatterFor(60_000, chatter);
  expect(shown().bridgeState).not.toBe('error');
  away(false, options);
  chatterFor(19_998, chatter);
  vi.advanceTimersByTime(1);
  expect(shown().bridgeState).not.toBe('error');
  vi.advanceTimersByTime(1);
  expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: 'load-no-progress' });
});
