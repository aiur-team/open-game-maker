/** Report measurable network transfers; cross-origin timings may be redacted. */
export function loadReport(duration: number, entries: PerformanceResourceTiming[]) {
  const fetched = entries.filter((entry) => entry.transferSize > 0);
  return {
    ms: Math.max(0, duration),
    fetchedBytes: fetched.reduce((sum, entry) => sum + entry.transferSize, 0),
    cachedBytes: 0,
    fetchedFiles: fetched.length,
    cachedFiles: 0,
    persisted: null,
  };
}
