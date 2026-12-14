import { expect, it } from 'vitest';
import { loadReport } from './load-report.js';

it('counts measurable transfers without claiming redacted timings were cached', () => {
  const entries = [{ transferSize: 100 }, { transferSize: 0 }, { transferSize: 50 }] as PerformanceResourceTiming[];
  expect(loadReport(15, entries)).toEqual({
    ms: 15,
    fetchedBytes: 150,
    cachedBytes: 0,
    fetchedFiles: 2,
    cachedFiles: 0,
    persisted: null,
  });
});
