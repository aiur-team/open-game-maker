import { describe, expect, it } from 'vitest';
import {
  collectPhoneReport,
  frameP95,
  invalidReadings,
  overPhoneLimit,
} from '../../../ops/bin/qa-phone-performance-budget.js';
import { comparePhoneVersions } from '../../../ops/bin/qa-phone-performance-compare.js';

describe('phone performance measurements', () => {
  const measurements = () => ({
    shell: { coldMs: 500, warmMs: 200, frameP95Ms: 17 },
    blobs: { coldMs: 8000, warmMs: 2000, frameP95Ms: 20 },
  });

  it('names each Blobs load above the phone limit', () => {
    expect(overPhoneLimit(measurements())).toEqual([]);
    const sample = measurements();
    sample.blobs.coldMs++;
    sample.blobs.warmMs++;
    expect(overPhoneLimit(sample)).toEqual([
      'blobs cold load: 8001 ms exceeds 8000 ms',
      'blobs warm load: 2001 ms exceeds 2000 ms',
    ]);
  });

  it('does not treat missing or invalid samples as a pass', () => {
    const sample = measurements();
    sample.shell.frameP95Ms = NaN;
    sample.blobs.warmMs = 0;
    expect(invalidReadings(sample)).toEqual([
      'shell frameP95Ms: invalid measurement',
      'blobs warmMs: invalid measurement',
    ]);
    expect(frameP95([])).toBeNaN();
    expect(frameP95([1, NaN])).toBeNaN();
    expect(invalidReadings({ blobs: { coldMs: 9000 } })).toContain('blobs warmMs: invalid measurement');
  });

  it('computes the nearest-rank p95 without changing samples', () => {
    const samples = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(frameP95(samples)).toBe(19);
    expect(samples[0]).toBe(20);
  });

  it('keeps an earlier reading if sampling later fails', async () => {
    const report = await collectPhoneReport(async (record) => {
      record({ blobs: { coldMs: 9000, warmMs: 2100 } });
      throw new Error('sampling failed');
    });
    expect(report.incomplete).toBe(true);
    expect(report.measurements.blobs?.coldMs).toBe(9000);
    expect(report.overLimit).toContain('blobs cold load: 9000 ms exceeds 8000 ms');
    expect(report.overLimit).toContain('blobs warm load: 2100 ms exceeds 2000 ms');
  });

  it('names a startup failure for surfaces without a measurement', async () => {
    const report = await collectPhoneReport(async () => {
      throw new Error('private startup detail');
    });
    expect(report.measurements.blobs?.error).toMatchObject({
      step: 'startup or cleanup',
      message: 'Browser measurement could not complete',
      screenshot: null,
    });
  });
});

describe('the next version beside the one players have', () => {
  const players = {
    shell: { coldMs: 20_000, warmMs: 9000, frameP95Ms: 17 },
    blobs: { coldMs: 14_900, warmMs: 7600, frameP95Ms: 33 },
  };
  /** Answers each measurement of the next version in turn; the version players have always reads the same. */
  const compare = async (...next: { shell?: object; blobs?: object }[]) => {
    const order: string[] = [];
    const result = await comparePhoneVersions((version) => {
      const change = version === 'next' ? next[order.filter((seen) => seen === 'next').length] : {};
      order.push(version);
      return collectPhoneReport(async () => ({
        shell: { ...players.shell, ...change?.shell },
        blobs: { ...players.blobs, ...change?.blobs },
      }));
    });
    return { order, ...result };
  };

  it('passes the same version, over the phone limit or not, and the spread of one version', async () => {
    const same = await compare({});
    expect(same).toMatchObject({ failures: [], incomplete: false, order: ['players', 'next'] });
    expect(same.rounds[0]!.next!.overLimit).toHaveLength(2);
    expect((await compare({ blobs: { coldMs: 15_600, warmMs: 8900 } })).failures).toEqual([]);
  });

  it('fails a version that is slower in two rounds, and names the number', async () => {
    const result = await compare({ blobs: { coldMs: 19_300 } }, { blobs: { coldMs: 19_500 } });
    expect(result.order).toEqual(['players', 'next', 'next', 'players']);
    expect(result.failures).toEqual(['Blobs, first load: 19500 ms, 14900 ms in the version players have (+31 %)']);
    const list = { shell: { coldMs: 26_000, frameP95Ms: 50 } };
    expect((await compare(list, list)).failures).toEqual([
      'games list, first load: 26000 ms, 20000 ms in the version players have (+30 %)',
      'games list, frame time: 50 ms, 17 ms in the version players have (+194 %)',
    ]);
  });

  it('lets a slow number go that the second round does not show again', async () => {
    expect((await compare({ blobs: { coldMs: 30_000 } }, { shell: { warmMs: 20_000 } })).failures).toEqual([]);
  });

  it('gives no verdict when a reading is missing', async () => {
    expect(await compare({ blobs: { warmMs: NaN } })).toMatchObject({ failures: [], incomplete: true });
    const second = await compare({ blobs: { coldMs: 30_000 } }, { blobs: { warmMs: NaN } });
    expect(second).toMatchObject({ failures: [expect.stringContaining('Blobs, first load')], incomplete: true });
  });

  it('does not take one picture more for a slower frame time', async () => {
    const oneMore = { shell: { frameP95Ms: 33.4 }, blobs: { frameP95Ms: 50 } };
    expect((await compare(oneMore, oneMore)).failures).toEqual([]);
  });
});
