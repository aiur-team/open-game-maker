import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Splits the web Playwright suite across CI runners by measured duration, not test count (#3027 follow-up).
 * Playwright's own sharding cuts the ordered test list into equal counts, which put every slow spec in shard 1
 * (22 min against 8 min). Each spec file goes to the shard with the least summed time so far, heaviest first; a file
 * missing from the timings counts as the median. Refresh the timings with `node e2e/support/shard-timings.mjs`.
 */
export function shardFiles(
  files: string[],
  timings: Record<string, number>,
  shard: { current: number; total: number },
  /** Seconds of tests that only the first shard runs. */
  reserved = 0,
): string[] {
  const known = Object.values(timings).sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)]! : 1;
  const weighted = files
    .map((file) => ({ file, seconds: timings[file] ?? fallback }))
    .sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file));
  const loads = Array.from({ length: shard.total }, (_, index) => (index === 0 ? reserved : 0));
  const assigned: string[][] = loads.map(() => []);
  for (const { file, seconds } of weighted) {
    const lightest = loads.indexOf(Math.min(...loads));
    loads[lightest]! += seconds;
    assigned[lightest]!.push(file);
  }
  return assigned[shard.current - 1]!.sort();
}

/** Spec files under the test directory, as `e2e/<path>` with forward slashes, to match the timings' keys. */
export function specFiles(testDir: string, root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.spec.ts')) out.push(relative(root, path).split(sep).join('/'));
    }
  };
  walk(testDir);
  return out.sort();
}

/** Anchored patterns for Playwright's testMatch, one per file. */
export function filePatterns(files: string[]): RegExp[] {
  return files.map(
    (file) => new RegExp(`(^|[\\\\/])${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\//g, '[\\\\/]')}$`),
  );
}

export function readTimings(path: string): Record<string, number> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, number>;
}
