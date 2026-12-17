import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { collectObjects, FsCdnTarget, type Ledger } from '../src/index.js';
import { scratch } from './helpers.js';

const key = (n: number) => `${n.toString(16).padStart(64, '0')}.png`;
const DAY = 86_400_000;
const empty: Ledger = { version: 1, objects: {} };

async function storeWith(count: number) {
  const store = new FsCdnTarget(join(await scratch(), 'cdn'));
  for (let n = 0; n < count; n += 1) await store.put(key(n), Buffer.from(String(n)));
  return store;
}

describe('reference GC', () => {
  it('never deletes an object a kept build references, however long ago it was stamped', async () => {
    // Every object looks unreferenced for a year; the keep set must still win.
    const stale: Ledger = {
      version: 1,
      objects: Object.fromEntries(
        Array.from({ length: 12 }, (_, n) => [
          key(n),
          { bytes: 1, builds: [], unreferencedSince: '2025-01-01T00:00:00Z' },
        ]),
      ),
    };
    for (let seed = 0; seed < 25; seed += 1) {
      const kept = new Map<string, string[]>();
      for (let n = 0; n < 12; n += 1)
        if ((n * 7 + seed) % 3 === 0)
          kept.set(`b_${seed}_${n % 4}`, [...(kept.get(`b_${seed}_${n % 4}`) ?? []), key(n)]);
      const referenced = new Set([...kept.values()].flat());
      const store = await storeWith(12);
      const { lines } = await collectObjects({
        target: store,
        ledger: stale,
        kept,
        now: new Date('2026-12-17T00:00:00Z'),
        apply: true,
      });
      for (const line of lines) {
        if (referenced.has(line.key)) expect(line.action).toBe('keep');
        else expect(line.action).toBe('deleted');
        expect(await store.head(line.key)).toEqual(referenced.has(line.key) ? expect.anything() : null);
      }
    }
  });

  it('stamps a newly unreferenced object and deletes it only after the grace period, when applied', async () => {
    const store = await storeWith(2);
    const kept = new Map([['b_live', [key(0)]]]);
    const start = new Date('2026-12-01T00:00:00Z');

    const first = await collectObjects({ target: store, ledger: empty, kept, now: start, apply: true });
    expect(first.ledger.objects[key(1)]).toEqual({ bytes: 1, builds: [], unreferencedSince: start.toISOString() });
    expect(first.lines.every(({ action }) => action === 'keep')).toBe(true);

    const later = new Date(start.getTime() + 14 * DAY);
    const dry = await collectObjects({ target: store, ledger: first.ledger, kept, now: later });
    expect(dry.lines.find((line) => line.key === key(1))?.action).toBe('delete');
    expect(await store.head(key(1))).not.toBeNull();

    const applied = await collectObjects({ target: store, ledger: first.ledger, kept, now: later, apply: true });
    expect(applied.lines.find((line) => line.key === key(1))?.action).toBe('deleted');
    expect(await store.head(key(1))).toBeNull();
    expect(await store.head(key(0))).not.toBeNull();
    expect(applied.ledger.objects[key(0)]).toEqual({ bytes: 1, builds: ['b_live'] });
  });

  it('restarts the grace period when a kept build references the object again', async () => {
    const store = await storeWith(1);
    const stamped: Ledger = {
      version: 1,
      objects: { [key(0)]: { bytes: 1, builds: [], unreferencedSince: '2026-11-01T00:00:00Z' } },
    };
    const again = await collectObjects({
      target: store,
      ledger: stamped,
      kept: new Map([['b', [key(0)]]]),
      now: new Date('2026-12-17T00:00:00Z'),
    });
    const dropped = await collectObjects({
      target: store,
      ledger: again.ledger,
      kept: new Map(),
      now: new Date('2026-12-18T00:00:00Z'),
    });
    expect(dropped.ledger.objects[key(0)]?.unreferencedSince).toBe('2026-12-18T00:00:00.000Z');
    expect(dropped.lines[0]?.action).toBe('keep');
  });
});
