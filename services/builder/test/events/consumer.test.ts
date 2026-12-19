import { AiurEventFeedError, AiurHttpError } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readCursor, startFeedConsumers, writeCursor, FEED_PATTERNS } from '../../src/events/index.js';
import { daemon, harness, SLUG } from './helpers.js';

const running: { stop(): Promise<void> }[] = [];
const EXPORTED_CATALOG_PATTERNS = [
  'ticket.*.lifecycle.changed',
  'ticket.*.usage.changed',
  'ticket.*.usage.spend_cap_reached',
  'ticket.*.cancel.result',
];

function validPattern(pattern: string): boolean {
  return pattern.split('.').every((segment) => segment === '*' || segment === '#' || /^[a-z0-9_-]+$/i.test(segment));
}

function narrows(requested: string, exported: string): boolean {
  const request = requested.split('.');
  const catalog = exported.split('.');
  if (request.length !== catalog.length) return false;
  return catalog.every((segment, index) => {
    const candidate = request[index];
    if (segment === '#') return true;
    if (segment === '*') return candidate !== '#';
    return candidate === segment;
  });
}

afterEach(async () => {
  for (const feed of running.splice(0)) await feed.stop();
});

function start(h: ReturnType<typeof harness>) {
  const feed = startFeedConsumers(h.deps);
  running.push(feed);
  return feed;
}

describe('feed consumers', () => {
  it('subscribes once per running daemon from the stored cursor with the exported topic patterns', async () => {
    const h = harness([daemon(), { ...daemon('other-game', 'everdred-games/other'), status: 'stopped' }]);
    writeCursor(h.db, SLUG, 811, 'epoch-1', new Date());
    const feed = start(h);
    await feed.tick();
    await feed.tick();

    expect(h.subscribe).toHaveBeenCalledTimes(1);
    expect(h.subscriptions[0]?.options).toMatchObject({ after: 811, patterns: FEED_PATTERNS });
    expect(FEED_PATTERNS).toEqual([
      'ticket.*.lifecycle.changed',
      'ticket.*.usage.changed',
      'ticket.*.usage.spend_cap_reached',
      'ticket.*.cancel.result',
    ]);
  });

  it('keeps every requested pattern valid and within the exported catalog', () => {
    for (const pattern of FEED_PATTERNS) {
      expect(validPattern(pattern), pattern).toBe(true);
      expect(
        EXPORTED_CATALOG_PATTERNS.some((exported) => narrows(pattern, exported)),
        `${pattern} must narrow an exported catalog pattern`,
      ).toBe(true);
    }
  });

  it('starts from 0 when no cursor is stored, and hands records to the projection with the daemon slug', async () => {
    const h = harness();
    const feed = start(h);
    await feed.tick();
    expect(h.subscriptions[0]?.options.after).toBe(0);

    const record = { type: 'gap', seq: 3, scope: '*', reason: 'exporter_start', from: null, to: 'x' } as const;
    h.subscriptions[0]?.options.onRecord(record);
    expect(h.apply.record).toHaveBeenCalledWith(SLUG, record);
  });

  it('on reset sets the cursor to head_seq and reads the issue once per active job', async () => {
    const h = harness();
    h.jobs.set(SLUG, [
      { jobId: 'j_142', ticket: '142' },
      { jobId: 'j_143', ticket: '143' },
    ]);
    writeCursor(h.db, SLUG, 10, null, new Date());
    const feed = start(h);
    await feed.tick();
    const client = h.clientFor(SLUG);
    client.issue.mockClear();
    h.apply.issue.mockClear();

    h.subscriptions[0]?.options.onReset({ oldest_seq: 400, head_seq: 900, epoch: 'epoch-2' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(readCursor(h.db, SLUG)).toBe(900);
    expect(client.issue.mock.calls.map(([id]) => id)).toEqual(['142', '143']);
    expect(h.apply.issue).toHaveBeenCalledTimes(2);
    expect(h.apply.issue).toHaveBeenCalledWith(SLUG, '142', expect.objectContaining({ issue_identifier: '142' }));
  });
  it('recovers a missing ticket from the tracker after a feed reset', async () => {
    const h = harness();
    const recover = vi.fn(async () => undefined);
    const reset = vi.fn();
    h.deps.onMissingIssue = recover;
    h.deps.onFeedReset = reset;
    const feed = start(h);
    await feed.tick();
    h.clientFor(SLUG).issue.mockRejectedValue(new AiurHttpError(404, 'issue_not_found', 'missing', 'http://127.0.0.1'));
    h.subscriptions[0]?.options.onReset({ oldest_seq: 400, head_seq: 900, epoch: 'epoch-2' });
    await vi.waitFor(() => expect(recover).toHaveBeenCalledWith(SLUG, '142'));
    expect(reset).toHaveBeenCalledWith(SLUG);
  });
  it('verifies a terminal ticket snapshot after a feed reset', async () => {
    const h = harness();
    const recover = vi.fn(async () => undefined);
    h.deps.onMissingIssue = recover;
    const feed = start(h);
    await feed.tick();
    h.clientFor(SLUG).issue.mockResolvedValue({ issue_identifier: '142', running: { state: 'agent:done' } });
    h.subscriptions[0]?.options.onReset({ oldest_seq: 1, head_seq: 2, epoch: 'epoch-2' });
    await vi.waitFor(() => expect(recover).toHaveBeenCalledWith(SLUG, '142'));
  });
  it('does not advance the reset cursor when resetting ticket fences fails', async () => {
    const h = harness();
    writeCursor(h.db, SLUG, 10, 'epoch-1', new Date());
    h.deps.onFeedReset = () => {
      writeCursor(h.db, 'other', 4, 'epoch-2', new Date());
      throw new Error('reset failed');
    };
    const feed = start(h);
    await feed.tick();

    expect(() => h.subscriptions[0]?.options.onReset({ oldest_seq: 1, head_seq: 2, epoch: 'epoch-2' })).toThrow(
      'reset failed',
    );
    expect(h.db.select().from(schema.aiurCursors).get()).toMatchObject({ lastSeq: 10, epoch: 'epoch-1' });
    expect(h.db.select().from(schema.aiurCursors).all()).toHaveLength(1);
  });
  it('assigns a fresh local epoch when a reset does not provide one', async () => {
    const h = harness();
    const feed = start(h);
    await feed.tick();
    h.subscriptions[0]?.options.onReset({ oldest_seq: 1, head_seq: 2 });
    const cursor = h.db.select().from(schema.aiurCursors).get();
    expect(cursor?.epoch).toMatch(/^local-reset:/);
  });

  // #1554: heartbeat positions keep a rarely matching feed's stored cursor near head, so a restart is a short replay.
  it('stores heartbeat positions without moving the cursor backwards', async () => {
    const h = harness();
    writeCursor(h.db, SLUG, 500, 'epoch-1', new Date());
    const feed = start(h);
    await feed.tick();
    const options = h.subscriptions[0]!.options;

    options.onPosition?.(48_000);
    expect(readCursor(h.db, SLUG)).toBe(48_000);
    options.onPosition?.(47_000);
    expect(readCursor(h.db, SLUG)).toBe(48_000);
  });

  // A record that failed to apply must still replay after a restart; a heartbeat must not checkpoint past it.
  it('stops storing heartbeat positions once a record fails to apply', async () => {
    const h = harness();
    writeCursor(h.db, SLUG, 500, 'epoch-1', new Date());
    const feed = start(h);
    await feed.tick();
    const options = h.subscriptions[0]!.options;
    h.apply.record.mockImplementationOnce(() => {
      throw new Error('sqlite busy');
    });

    options.onRecord({ type: 'gap', seq: 600, scope: '*', reason: 'exporter_start', from: null, to: 'x' });
    options.onPosition?.(48_000);
    expect(readCursor(h.db, SLUG)).toBe(500);
  });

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
    const feed = start(h);
    await feed.tick();
    const first = h.subscriptions[0]!.options;
    const event = (seq: number) =>
      ({ type: 'event', seq, topic: 'ticket.142.lifecycle.changed', payload: {}, observed_at: 'x' }) as never;

    first.onRecord(event(2));
    first.onRecord(event(3));
    expect(h.apply.record.mock.calls.map(([, record]) => (record as { seq: number }).seq)).toEqual([2]);
    expect(readCursor(h.db, SLUG)).toBe(1);
    expect(first.signal.aborted).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 0));
    await feed.tick();
    expect(h.subscribe).toHaveBeenCalledTimes(2);
    expect(h.subscriptions[1]!.options.after).toBe(1);
  });

  it('stops the consumer when listDaemons no longer lists the daemon', async () => {
    const h = harness();
    const feed = start(h);
    await feed.tick();
    const signal = h.subscriptions[0]?.options.signal;
    expect(signal?.aborted).toBe(false);

    h.listed.daemons = [];
    await feed.tick();
    expect(signal?.aborted).toBe(true);

    h.listed.daemons = [daemon()];
    await feed.tick();
    expect(h.subscribe).toHaveBeenCalledTimes(2);
  });

  it('alerts on feature_disabled and does not resubscribe while the daemon stays running', async () => {
    const h = harness();
    const feed = start(h);
    await feed.tick();
    h.subscriptions[0]?.options.onError(new AiurEventFeedError('feature_disabled'));
    h.subscriptions[0]?.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await feed.tick();

    expect(h.alerts).toEqual([expect.stringContaining('events.export.enabled')]);
    expect(h.subscribe).toHaveBeenCalledTimes(1);
  });

  it('stop() aborts every consumer', async () => {
    const h = harness();
    const feed = startFeedConsumers(h.deps);
    await feed.tick();
    await feed.stop();
    expect(h.subscriptions[0]?.options.signal.aborted).toBe(true);
  });
});
