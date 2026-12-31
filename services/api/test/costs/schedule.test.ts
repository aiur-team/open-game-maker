import { describe, expect, it, vi } from 'vitest';

import { type CostReader, CostReadError, type ReadResult } from '../../src/costs/reading.js';
import { readDueCosts } from '../../src/costs/schedule.js';
import { costRows, READ_PROVIDERS, type ReadProvider } from '../../src/costs/store.js';
import { makeDeps } from '../helpers.js';

const at = (time: string) => new Date(`2026-12-11T${time}:00.000Z`);
const bill = (spentUsd: number): ReadResult => ({
  basis: 'reported',
  spentUsd,
  periodStart: new Date('2026-12-01T00:00:00Z'),
  periodEnd: new Date('2027-01-01T00:00:00Z'),
});

function setup(railway: CostReader) {
  const deps = makeDeps();
  const read = vi.fn(railway);
  const readers = Object.fromEntries(
    READ_PROVIDERS.map((provider) => [provider, provider === 'railway' ? read : async () => 'unset']),
  ) as Record<ReadProvider, CostReader>;
  return {
    deps,
    read,
    tick: (time: string) => readDueCosts(deps, readers, at(time)),
    row: () => costRows(deps.db).find(({ provider }) => provider === 'railway'),
  };
}

describe('scheduled bill readings', () => {
  it('reads a provider at most once an hour, also after a restart', async () => {
    const { tick, read, row } = setup(async () => bill(2.5));
    await tick('08:00');
    // The turn is in the database, so a new process that starts now finds it taken.
    await tick('08:59');
    expect(read).toHaveBeenCalledTimes(1);
    expect(row()).toMatchObject({ spentMicroUsd: 2_500_000, readAt: at('08:00').toISOString(), failedAt: null });
    await tick('09:00');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('takes the turn before it asks, so a crash in the middle does not ask again', async () => {
    const { tick, read } = setup(() => new Promise(() => undefined));
    void tick('08:00');
    void tick('08:10');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps the last figure when a read fails, and waits longer each time', async () => {
    let answer: () => ReadResult = () => bill(2.5);
    const { tick, read, row, deps } = setup(async () => answer());
    await tick('08:00');
    answer = () => {
      throw new CostReadError('HTTP 503');
    };
    await tick('09:00');
    expect(row()).toMatchObject({
      spentMicroUsd: 2_500_000,
      readAt: at('08:00').toISOString(),
      failedAt: at('09:00').toISOString(),
      nextTryAt: at('10:00').toISOString(),
    });
    await tick('10:00');
    expect(row()?.nextTryAt).toBe(at('12:00').toISOString());
    await tick('11:59');
    expect(read).toHaveBeenCalledTimes(3);
    await tick('12:00');
    expect(row()).toMatchObject({ failures: 3, nextTryAt: at('16:00').toISOString() });
    answer = () => bill(3);
    await tick('16:00');
    expect(row()).toMatchObject({ spentMicroUsd: 3_000_000, failedAt: null, failures: 0 });
    expect(deps.lines.filter(({ event }) => event === 'cost_read_failed')).toHaveLength(3);
  });

  it('never writes what a library or a provider said to the log', async () => {
    const { tick, deps } = setup(async () => {
      throw new TypeError('fetch failed for https://example.test/?key=fixture-secret');
    });
    await tick('08:00');
    expect(deps.lines).toContainEqual({
      event: 'cost_read_failed',
      provider: 'railway',
      reason: 'TypeError',
      failures: 1,
    });
    expect(JSON.stringify(deps.lines)).not.toContain('fixture-secret');
  });

  it('has no figure after the key is gone, and looks again soon for a new one', async () => {
    let answer: ReadResult = bill(2.5);
    const { tick, row } = setup(async () => answer);
    await tick('08:00');
    answer = 'unset';
    await tick('09:00');
    expect(row()).toMatchObject({ spentMicroUsd: null, readAt: null, nextTryAt: at('09:05').toISOString() });
  });
});
