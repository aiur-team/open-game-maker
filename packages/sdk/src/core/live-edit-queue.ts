import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

const orderedMessages = new Set([
  'mode.set',
  'mode:edit',
  'mode:play',
  'scene.apply',
  'editor.scene.here',
  'design.apply',
  'editor.action',
  'editor.arena',
  'editor.scene.load',
  'editor.test',
  'editor.time',
  'editor.mark',
  'editor.start',
]);

export function shouldQueueLiveEdit(type: string, roomAttached: boolean): boolean {
  return orderedMessages.has(type) && !(type === 'editor.arena' && roomAttached);
}

/** Bound pending game hooks and queued messages; a timed-out world is no longer safe to use. */
export function createLiveEditQueue<D, S>(current: () => RuntimeImpl<D, S> | undefined, send: SendEnvelope) {
  let pending: Promise<void> | undefined;
  let waiting = 0;
  const stillActive = (active: RuntimeImpl<D, S>) => current() === active;
  function failClosed(code: string, message: string) {
    const active = current();
    if (!active) return;
    try {
      send('error', { code, message });
    } finally {
      active.dispose();
    }
  }
  function enqueue(task: () => void | Promise<void>) {
    if (pending && waiting >= 8) {
      failClosed('live_edit_overflow', 'Too many live edits are waiting');
      return;
    }
    let result: void | Promise<void>;
    if (pending) {
      waiting += 1;
      result = pending.then(() => {
        waiting -= 1;
        if (current()) return task();
      });
    } else result = task();
    if (!result) return;
    const queued = Promise.resolve(result).catch(() => undefined);
    pending = queued;
    void queued.then(() => {
      if (pending === queued) pending = undefined;
    });
  }
  function waitForHook(
    active: RuntimeImpl<D, S>,
    result: Promise<void>,
    success: () => void,
    failure: (error: unknown) => void,
  ) {
    return new Promise<void>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          if (stillActive(active)) failClosed('live_edit_timeout', 'The live edit did not finish');
        } catch {
          // A failed disposal must not leave later requests waiting forever.
        } finally {
          resolve();
        }
      }, 8_000);
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          callback();
        } catch {
          if (stillActive(active)) failClosed('live_edit_failed', 'The live edit could not be confirmed');
        } finally {
          resolve();
        }
      };
      void result.then(
        () => finish(success),
        (error: unknown) => finish(() => failure(error)),
      );
    });
  }
  return { stillActive, failClosed, enqueue, waitForHook };
}
