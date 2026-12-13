import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';
import { testTempDir } from '../../../scripts/test/temp-directories.js';

// Opt in with OGM_TEST_REAL_LIBRARY pointing to the host library with its existing search snapshot.
// Build @ogm/gm-cli first so the subprocess measures the published entry point without Vitest's transformer.
const library = process.env.OGM_TEST_REAL_LIBRARY;
const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const pack = 'kaykit-forest-nature-pack';
// Include CLI startup and the follow-up tool lookup even when the shared host is busy.
const elapsedLimitMs = 20_000;
const rssLimitKiB = 250 * 1024;
const reportRss = `data:text/javascript,${encodeURIComponent(`
  import { writeSync } from 'node:fs';
  import { isMainThread } from 'node:worker_threads';
  if (isMainThread) {
    process.on('exit', () => writeSync(2, 'search_peak_rss_kib=' + process.resourceUsage().maxRSS + '\\n'));
  }
`)}`;

it.skipIf(!library)(
  'answers a real allowed catalogue search within 20 seconds and below 250 MiB peak RSS',
  () => {
    const assetsRoot = resolve(library!);
    expect(existsSync(join(assetsRoot, 'index/catalog-search.sqlite')), 'the real search snapshot must exist').toBe(
      true,
    );
    const root = testTempDir('gm-assets-search-budget-');
    execFileSync('git', ['init', '-q', root]);
    const cwd = join(root, 'games', 'search-budget');
    const docs = join(root, 'docs', 'search-budget');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(docs, { recursive: true });
    writeFileSync(join(cwd, 'gm.manifest.json'), '{}');
    writeFileSync(
      join(docs, 'assets.pack-rules.json'),
      JSON.stringify({ version: 1, packs: [{ id: pack, addedBy: 'test' }], excluded: [] }),
    );

    const started = performance.now();
    const result = spawnSync(process.execPath, ['--import', reportRss, cli, 'assets', 'search', 'rock', '--allowed'], {
      cwd,
      env: { ...process.env, OGM_ASSETS_ROOT: assetsRoot, GM_EVENTS_FILE: join(root, 'events.jsonl') },
      encoding: 'utf8',
      timeout: elapsedLimitMs,
      killSignal: 'SIGKILL',
    });
    const elapsedMs = performance.now() - started;
    expect(result.error, result.stderr).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    const hits = result.stdout.trim().split('\n');
    expect(hits.some((hit) => hit.startsWith(`t1:${pack}/`))).toBe(true);
    expect(hits.every((hit) => hit.startsWith(`t1:${pack}/`) || hit.startsWith(`t1:${pack}@`))).toBe(true);
    const peakRssKiB = Number(/^search_peak_rss_kib=(\d+)$/m.exec(result.stderr)?.[1]);
    expect(peakRssKiB, result.stderr).toBeGreaterThan(0);
    expect(peakRssKiB).toBeLessThan(rssLimitKiB);
    expect(elapsedMs).toBeLessThan(elapsedLimitMs);
    console.info(
      `Allowed rock search took ${elapsedMs.toFixed(0)} ms with ${(peakRssKiB / 1024).toFixed(1)} MiB peak RSS`,
    );
  },
  30_000,
);
