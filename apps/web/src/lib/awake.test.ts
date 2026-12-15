// @vitest-environment jsdom
import { focusManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { awakeInterval, holdAwake, IDLE_AFTER_MS, isAwake, watchAwake, whileAwake, whileVisible } from './awake';

let visibility: DocumentVisibilityState = 'visible';
let stopWatching: () => void;

function show(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  stopWatching = watchAwake();
});

afterEach(() => {
  stopWatching();
  focusManager.setFocused(undefined);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('awake tab', () => {
  it('sleeps after two untouched minutes and wakes on input', async () => {
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS - 1);
    expect(isAwake()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(isAwake()).toBe(false);
    window.dispatchEvent(new Event('pointerdown'));
    expect(isAwake()).toBe(true);
  });

  it('stays awake while held, but not while hidden', async () => {
    const release = holdAwake();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS * 3);
    expect(isAwake()).toBe(true);
    show('hidden');
    expect(isAwake()).toBe(false);
    show('visible');
    release();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    expect(isAwake()).toBe(false);
  });

  it('pauses interval timers in a hidden tab and runs an overdue one on return', async () => {
    const run = vi.fn();
    const stop = awakeInterval(run, 30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(1);
    show('hidden');
    await vi.advanceTimersByTimeAsync(300_000);
    expect(run).toHaveBeenCalledTimes(1);
    show('visible');
    expect(run).toHaveBeenCalledTimes(2);
    stop();
  });

  it('pauses query polling in an idle tab', async () => {
    const client = new QueryClient();
    client.mount();
    const queryFn = vi.fn(async () => 1);
    const stop = new QueryObserver(client, { queryKey: ['poll'], queryFn, refetchInterval: 30_000 }).subscribe(
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    const read = queryFn.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(queryFn).toHaveBeenCalledTimes(read);
    stop();
    client.unmount();
  });

  it('drops an awake connection when idle and keeps a visible one until hidden', async () => {
    const awake = vi.fn(() => vi.fn());
    const visible = vi.fn(() => vi.fn());
    const stopAwake = whileAwake(awake);
    const stopVisible = whileVisible(visible);
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    expect(awake.mock.results[0]!.value).toHaveBeenCalled();
    expect(visible.mock.results[0]!.value).not.toHaveBeenCalled();
    show('hidden');
    expect(visible.mock.results[0]!.value).toHaveBeenCalled();
    show('visible');
    expect(awake).toHaveBeenCalledTimes(2);
    expect(visible).toHaveBeenCalledTimes(2);
    stopAwake();
    stopVisible();
  });
});
