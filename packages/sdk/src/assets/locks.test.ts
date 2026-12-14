import { describe, expect, it, vi } from 'vitest';

import { withOptionalLock } from './locks.js';

describe('optional cache lock', () => {
  it('falls back when a lock request throws synchronously', async () => {
    const callback = vi.fn(() => 'loaded');
    const locks = {
      request: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    };
    await expect(withOptionalLock(locks, 'cache', {}, callback)).resolves.toBe('loaded');
    expect(callback).toHaveBeenCalledOnce();
  });

  it('does not retry a callback that fails with SecurityError', async () => {
    const callback = vi.fn(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const locks = {
      request: async <T>(
        _name: string,
        _options: LockOptions,
        run: (lock: Lock | null) => Promise<T> | T,
      ): Promise<T> => run({} as Lock),
    };
    await expect(withOptionalLock(locks, 'cache', {}, callback)).rejects.toMatchObject({ name: 'SecurityError' });
    expect(callback).toHaveBeenCalledOnce();
  });

  it('propagates other lock errors', async () => {
    const callback = vi.fn();
    const locks = {
      request: async () => {
        throw new Error('broken');
      },
    };
    await expect(withOptionalLock(locks, 'cache', {}, callback)).rejects.toThrow('broken');
    expect(callback).not.toHaveBeenCalled();
  });
});
