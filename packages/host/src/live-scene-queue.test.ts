import { expect, it, vi } from 'vitest';
import { createLiveSceneQueue } from './live-scene-queue.js';

const scene = {
  schemaVersion: 1 as const,
  game: 'game',
  scene: 'room',
  packAdapter: 'test',
  layers: {},
  objects: {},
  hd2d: {},
};

it('coalesces a fast brush stroke and waits for the last snapshot before Play', async () => {
  vi.useFakeTimers();
  try {
    const send = vi.fn(async () => {});
    const queue = createLiveSceneQueue(send);
    const updates = Array.from({ length: 8 }, (_, index) => queue.apply({ ...scene, packAdapter: `test-${index}` }));
    const flushed = vi.fn();
    const wait = queue.flush().then(flushed);
    await vi.advanceTimersByTimeAsync(199);
    expect(send).toHaveBeenCalledTimes(1);
    expect(flushed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([...updates, wait]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ packAdapter: 'test-7' }), undefined);
  } finally {
    vi.useRealTimers();
  }
});

it('blocks Play after a failed scene until a later update succeeds', async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error('rejected')).mockResolvedValue(undefined);
  const queue = createLiveSceneQueue(send);
  await expect(queue.apply(scene)).rejects.toThrow('rejected');
  await expect(queue.flush()).rejects.toThrow('not confirmed');
  await queue.apply(scene);
  await expect(queue.flush()).resolves.toBeUndefined();
});

it('keeps scene loads and later edits in submission order', async () => {
  vi.useFakeTimers();
  try {
    const calls: string[] = [];
    const queue = createLiveSceneQueue(async (doc) => {
      calls.push(doc.scene);
    });
    const first = queue.apply(scene);
    const second = queue.apply({ ...scene, scene: 'second' });
    const load = queue.run(async () => {
      calls.push('load');
    });
    const third = queue.apply({ ...scene, scene: 'third' });
    await vi.runAllTimersAsync();
    await Promise.all([first, second, load, third]);
    expect(calls).toEqual(['room', 'second', 'load', 'third']);
  } finally {
    vi.useRealTimers();
  }
});

it('blocks Play after overflow until that scene is retried', async () => {
  vi.useFakeTimers();
  try {
    const queue = createLiveSceneQueue(async () => {});
    const updates = Array.from({ length: 9 }, (_, index) => queue.apply({ ...scene, scene: `room-${index}` }));
    const rejected = queue.apply({ ...scene, scene: 'overflow' });
    await expect(rejected).rejects.toThrow('Too many');
    await vi.runAllTimersAsync();
    await Promise.all(updates);
    await expect(queue.flush()).rejects.toThrow('not confirmed');
    const retry = queue.apply({ ...scene, scene: 'overflow' });
    await vi.runAllTimersAsync();
    await retry;
    await expect(queue.flush()).resolves.toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it('does not let an older in-flight snapshot clear a later overflow', async () => {
  vi.useFakeTimers();
  try {
    let finish!: () => void;
    const send = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    send.mockResolvedValue(undefined);
    const queue = createLiveSceneQueue(send);
    const first = queue.apply(scene);
    const updates = Array.from({ length: 8 }, (_, index) => queue.apply({ ...scene, scene: `room-${index}` }));
    await expect(queue.apply({ ...scene, packAdapter: 'newer' })).rejects.toThrow('Too many');
    finish();
    await vi.runAllTimersAsync();
    await Promise.all([first, ...updates]);
    await expect(queue.flush()).rejects.toThrow('not confirmed');
    const retry = queue.apply({ ...scene, packAdapter: 'newer' });
    await vi.runAllTimersAsync();
    await retry;
    await expect(queue.flush()).resolves.toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
