import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountGameFrame, type GameFrameState, type MountGameFrameOptions } from './frame';
import { FIRST_FRAME_SILENCE_MS, LOAD_SILENCE_MS } from './load-watchdog';

const manifest = { id: 'game', inputs: { actions: {} } } as unknown as GameManifest;
const progress = { phase: 'boot' as const, loaded: 3, total: 100, cachedBytes: 0 };
const loaded = { ms: 1, fetchedBytes: 1, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false };
const MINUTES = 5 * 60_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function mount(extra: Partial<MountGameFrameOptions> = {}) {
  let options!: GameFrameOptions;
  const listeners = new Map<string, (payload: unknown) => void>();
  const send = vi.fn();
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
    ...extra,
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
        restoreSave: vi.fn(async (save: unknown) => save) as never,
        send,
        dispose: vi.fn(),
      };
    },
  });
  return {
    options,
    send,
    /** What the screen was last told, not only what the controller holds. */
    shown: () => states.at(-1) ?? controller.state(),
    talkToRoom: () => listeners.get('net.ready')!({ ready: true }),
  };
}

describe('a game that is still running', () => {
  it.each([
    ['load-stalled', LOAD_SILENCE_MS],
    ['first-frame-stalled', FIRST_FRAME_SILENCE_MS],
  ] as const)('takes back %s when the lobby answers its room', (code, limit) => {
    const { options, shown, talkToRoom } = mount();
    options.onReady?.(manifest, []);
    if (code === 'load-stalled') options.onLoad?.({ t: 'load.progress', payload: progress });
    vi.advanceTimersByTime(limit);
    expect(shown().errorCode).toBe(code);
    talkToRoom();
    expect(shown()).toMatchObject({ bridgeState: 'ready', manifest });
    vi.advanceTimersByTime(limit - 1);
    expect(shown().bridgeState).toBe('ready');
    // Silent again, and no load progress since: the room's answer no longer holds the screen.
    vi.advanceTimersByTime(1);
    expect(shown().errorCode).toBe('load-no-progress');
  });

  it('takes back a stall when files arrive again after a break in the connection', () => {
    const { options, shown } = mount();
    options.onLoad?.({ t: 'load.progress', payload: progress });
    vi.advanceTimersByTime(LOAD_SILENCE_MS);
    expect(shown().errorCode).toBe('load-stalled');
    options.onAssetProgress?.(0);
    expect(shown().bridgeState).toBe('ready');
  });

  it('gives a game that was ready too late its design', () => {
    const { options, send, shown } = mount();
    options.onLoad?.({ t: 'load.progress', payload: progress });
    vi.advanceTimersByTime(LOAD_SILENCE_MS);
    expect(shown().errorCode).toBe('load-stalled');
    options.onReady?.(manifest, []);
    expect(send).toHaveBeenCalledWith('design.apply', expect.anything());
    expect(shown()).toMatchObject({ bridgeState: 'ready', manifest });
  });

  it('starts a game without a save slower than its 55 s deadline, before any stall limit', async () => {
    const { options, send, shown } = mount({ startupRestore: () => new Promise(() => {}) });
    options.onLoad?.({ t: 'load.progress', payload: progress });
    options.onReady?.({ ...manifest, asyncSaves: true }, [], true);
    await vi.advanceTimersByTimeAsync(LOAD_SILENCE_MS - 1);
    expect(send).toHaveBeenCalledWith('lifecycle.resume', {});
    expect(shown()).toMatchObject({ bridgeState: 'ready', manifest, startupSaveError: true });
    expect(shown().errorCode).toBeUndefined();
  });

  it('shows a game that has drawn itself, although its loading never ended', () => {
    const { options, shown } = mount();
    options.onReady?.(manifest, []);
    options.onLoad?.({ t: 'load.progress', payload: progress });
    options.onLoad?.({ t: 'load.frame', payload: {} });
    vi.advanceTimersByTime(MINUTES);
    expect(shown()).toMatchObject({ bridgeState: 'ready', firstFrame: true, load: { done: true } });
  });
});

describe('a game that is really dead', () => {
  it.each([
    ['load-stalled', () => [{ t: 'load.progress' as const, payload: progress }]],
    ['first-frame-stalled', () => []],
    ['first-frame-stalled', () => [{ t: 'load.done' as const, payload: loaded }]],
  ])('gets "Try again" when it never answers (%s)', (code, events) => {
    const { options, shown } = mount();
    options.onReady?.(manifest, []);
    for (const event of events()) options.onLoad?.(event);
    vi.advanceTimersByTime(FIRST_FRAME_SILENCE_MS);
    expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: code });
    vi.advanceTimersByTime(MINUTES);
    expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: code });
  });

  it.each([
    ['crashed while it started', 'boot_failed'],
    ['crashed while it ran', 'runtime_failed'],
    ['never got ready', 'ready-timeout'],
    ['has left its frame', 'frame-navigation'],
    ['was cut off', 'bridge-abuse'],
  ])('keeps "Try again" when it %s (%s), whatever still arrives', (_what, code) => {
    const { options, shown, talkToRoom } = mount();
    options.onReady?.(manifest, []);
    options.onLoad?.({ t: 'load.progress', payload: progress });
    options.onError?.({ code, message: 'gone' });
    talkToRoom();
    options.onAssetProgress?.(0);
    options.onLoad?.({ t: 'load.progress', payload: progress });
    options.onReady?.(manifest, []);
    vi.advanceTimersByTime(MINUTES);
    expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: code });
  });
});

describe('a frame that says its start failed', () => {
  const lost = { code: 'frame-bootstrap', message: 'The game could not start.' } as const;

  it('fails at once', () => {
    const { options, shown } = mount();
    options.onError?.(lost);
    options.onError?.({ code: 'ready-timeout', message: 'silent since' });
    expect(shown()).toMatchObject({ bridgeState: 'error', errorCode: 'frame-bootstrap' });
  });

  it('goes on when it has drawn itself, and keeps a reason it gave before', () => {
    const { options, shown } = mount();
    options.onReady?.(manifest, []);
    options.onLoad?.({ t: 'load.frame', payload: {} });
    options.onError?.(lost);
    expect(shown().bridgeState).toBe('ready');
    options.onError?.({ code: 'boot_failed', message: 'broken' });
    options.onError?.(lost);
    expect(shown().errorCode).toBe('boot_failed');
  });
});
