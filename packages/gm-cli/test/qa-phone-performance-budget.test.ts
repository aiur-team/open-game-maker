import { describe, expect, it } from 'vitest';
import { collectPhoneReport, frameP95, judgePhonePerformance } from '../../../ops/bin/qa-phone-performance-budget.js';

describe('phone performance measurements', () => {
  const measurements = () => ({
    shell: { coldMs: 500, warmMs: 200, frameP95Ms: 17 },
    blobs: { coldMs: 8000, warmMs: 2000, frameP95Ms: 20 },
  });

  it('accepts the exact Blobs budgets and reports each miss separately', () => {
    expect(judgePhonePerformance(measurements())).toEqual([]);
    const sample = measurements();
    sample.blobs.coldMs++;
    sample.blobs.warmMs++;
    expect(judgePhonePerformance(sample)).toEqual([
      'blobs cold load: 8001 ms exceeds 8000 ms',
      'blobs warm load: 2001 ms exceeds 2000 ms',
    ]);
  });

  it('does not treat missing or invalid samples as a pass', () => {
    const sample = measurements();
    sample.shell.frameP95Ms = NaN;
    sample.blobs.warmMs = 0;
    expect(judgePhonePerformance(sample)).toEqual([
      'shell frameP95Ms: invalid measurement',
      'blobs warmMs: invalid measurement',
    ]);
    expect(frameP95([])).toBeNaN();
    expect(frameP95([1, NaN])).toBeNaN();
    expect(judgePhonePerformance({ blobs: { coldMs: 9000 } })).toContain('blobs warmMs: invalid measurement');
    expect(judgePhonePerformance({ blobs: { coldMs: 9000 } })).toContain('blobs cold load: 9000 ms exceeds 8000 ms');
  });

  it('computes the nearest-rank p95 without changing samples', () => {
    const samples = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(frameP95(samples)).toBe(19);
    expect(samples[0]).toBe(20);
  });

  it('retains an earlier budget miss if sampling later fails', async () => {
    const report = await collectPhoneReport(async (record) => {
      record({ blobs: { coldMs: 9000, warmMs: 2100 } });
      throw new Error('sampling failed');
    });
    expect(report.incomplete).toBe(true);
    expect(report.measurements.blobs?.coldMs).toBe(9000);
    expect(report.failures).toContain('blobs cold load: 9000 ms exceeds 8000 ms');
    expect(report.failures).toContain('blobs warm load: 2100 ms exceeds 2000 ms');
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
