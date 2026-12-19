import { afterEach, describe, expect, it } from 'vitest';

import { readCursor, startFeedConsumers, writeCursor } from '../../src/events/index.js';
import { harness, SLUG } from './helpers.js';

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const feed of running.splice(0)) await feed.stop();
});

describe('feed cursor after a failed apply', () => {
  // Probe (2026-12-18): event 2 failed, event 3 applied and stored cursor 3, so a restart resumed after 3 and event 2
  // was never applied. The applied cursor must stay contiguous: nothing past a failed record is applied.
  it('applies nothing after a failed record and resubscribes from the last contiguous seq', async () => {
    const h = harness();
    writeCursor(h.db, SLUG, 1, 'epoch-1', new Date());
    // The real projection stores each applied record's seq as the cursor.
    h.apply.record.mockImplementation((_slug: string, record: { seq: number }) => {
      if (record.seq === 2) throw new Error('sqlite busy');
      writeCursor(h.db, SLUG, record.seq, 'epoch-1', new Date());
    });
    const feed = startFeedConsumers(h.deps);
    running.push(feed);
    await feed.tick();
    const first = h.subscriptions[0]!.options;
    const event = (seq: number) =>
      ({ type: 'event', seq, topic: 'ticket.142.lifecycle.changed', payload: {}, observed_at: 'x' }) as never;

    first.onRecord(event(2));
    first.onRecord(event(3));
    first.onPosition?.(3);
    expect(h.apply.record.mock.calls.map(([, record]) => (record as { seq: number }).seq)).toEqual([2]);
    expect(readCursor(h.db, SLUG)).toBe(1);
    expect(first.signal.aborted).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 0));
    await feed.tick();
    expect(h.subscribe).toHaveBeenCalledTimes(2);
    expect(h.subscriptions[1]!.options.after).toBe(1);
  });
});
