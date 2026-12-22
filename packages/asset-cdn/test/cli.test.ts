import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runAssetCdnCli } from '../src/cli.js';
import { FsCdnTarget, MANIFEST_FILE, publishBuildObjects } from '../src/index.js';
import { scratch, sha, writeBuild } from './helpers.js';

const GB = 1_000_000_000;

function output() {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
  vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
  return lines;
}

afterEach(() => vi.restoreAllMocks());

describe('ogm-asset-cdn gc', () => {
  it('lists only objects no present build references, and deletes nothing without --apply', async () => {
    const dir = await scratch();
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const live = join(dir, 'games', 'g', 'b_live');
    const collected = join(dir, 'games', 'g', 'b_old');
    await writeBuild(live, { asset: ['shared', 'live-only'] });
    await writeBuild(collected, { asset: ['shared', 'old-only'] });
    await publishBuildObjects(store, live);
    await publishBuildObjects(store, collected);
    const db = new DatabaseSync(join(dir, 'ogm.sqlite3'));
    db.exec('CREATE TABLE builds (id TEXT, artifact TEXT, artifact_path TEXT, status TEXT, created_at TEXT)');
    const insert = db.prepare('INSERT INTO builds VALUES (?, ?, ?, ?, ?)');
    insert.run('b_live', 'present', live, 'tested', '2026-11-01T00:00:00Z');
    insert.run('b_old', 'gc', collected, 'tested', '2026-11-01T00:00:00Z');
    // A stale build row whose publish died long ago holds nothing and does not block --apply.
    insert.run('b_gone', 'present', join(dir, 'missing'), 'building', '2026-11-01T00:00:00Z');
    const args = [
      'gc',
      '--db',
      join(dir, 'ogm.sqlite3'),
      '--target-dir',
      join(dir, 'cdn'),
      '--ledger',
      join(dir, 'ledger.json'),
    ];

    const lines = output();
    expect(await runAssetCdnCli(args, new Date('2026-12-01T00:00:00Z'))).toBe(0);
    expect(await runAssetCdnCli([...args, '--apply'], new Date('2026-12-14T23:59:59Z'))).toBe(0);
    expect(lines.filter((line) => /^(delete|deleted) /u.test(line))).toEqual([]);
    expect(await runAssetCdnCli(args, new Date('2026-12-15T00:00:00Z'))).toBe(0);

    const ledger = JSON.parse(await readFile(join(dir, 'ledger.json'), 'utf8'));
    const doomed = Object.entries(ledger.objects as Record<string, { builds: string[] }>).filter(
      ([, o]) => !o.builds.length,
    );
    // The collected build's own object and its manifest; the shared object and the live build's manifest stay.
    const oldManifest = (await readFile(join(collected, MANIFEST_FILE), 'utf8')).trim();
    expect(doomed.map(([key]) => key).sort()).toEqual([oldManifest, `${sha(Buffer.from('old-only'))}.png`].sort());
    expect(lines.filter((line) => line.startsWith('delete '))).toHaveLength(2);
    expect(lines.at(-1)).toBe('CDN GC dry run: 5 stored, 2 would be deleted, grace 14 days');
    for (const [key] of doomed) expect(await store.head(key)).not.toBeNull();

    // A publish registered minutes ago has no folder yet and may reuse the doomed object: --apply deletes nothing.
    insert.run('b_new', 'present', join(dir, 'games', 'g', 'b_new'), 'building', '2026-12-15T00:00:00Z');
    expect(await runAssetCdnCli([...args, '--apply'], new Date('2026-12-15T00:10:00Z'))).toBe(1);
    expect(lines.at(-1)).toContain('publish in flight (b_new)');
    for (const [key] of doomed) expect(await store.head(key)).not.toBeNull();

    expect(await runAssetCdnCli([...args, '--apply'], new Date('2026-12-15T02:00:00Z'))).toBe(0);
    db.close();
    expect(lines.at(-1)).toBe('CDN GC applied: 5 stored, 2 deleted, grace 14 days');
    const deleted = new Set(doomed.map(([key]) => key));
    for (const key of Object.keys(ledger.objects as object)) {
      expect(await store.head(key)).toEqual(deleted.has(key) ? null : expect.anything());
    }
  });
});

describe('ogm-asset-cdn report', () => {
  it('prints the storage line and raises cdn-budget only above the cap', async () => {
    const dir = await scratch();
    const store = new FsCdnTarget(join(dir, 'cdn'));
    await store.put(`${'a'.repeat(64)}.png`, Buffer.alloc(1000));
    await writeFile(
      join(dir, 'usage.json'),
      JSON.stringify({ egressBytes24h: 5 * GB, requests24h: 1200, egressBytesMonth: 230 * GB }),
    );
    const attention = join(dir, 'attention');
    const pricing = JSON.stringify({ egressPerGb: 0.01, minimumMonthly: 1 });
    const args = [
      'report',
      '--target-dir',
      join(dir, 'cdn'),
      '--pricing',
      pricing,
      '--usage',
      join(dir, 'usage.json'),
      '--attention',
      attention,
    ];
    const now = new Date('2026-12-17T10:00:00Z');

    const lines = output();
    expect(await runAssetCdnCli([...args, '--cap-usd', '5'], now)).toBe(0);
    expect(lines).toEqual([
      'CDN storage at=2026-12-17T10:00:00.000Z stored=0.000 GB objects=1 egress_24h=5000000000 bytes requests_24h=1200 cost_mtd=$2.30 worker_requests_24h=n/a',
    ]);
    await expect(readFile(attention, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    expect(await runAssetCdnCli([...args, '--cap-usd', '2'], now)).toBe(0);
    expect(lines.at(-1)).toBe('HS_ATTENTION cdn-budget: month-to-date cost $2.30 is over the $2.00 monthly cap');
    expect(await readFile(attention, 'utf8')).toBe(
      '- 10:00Z HS_ATTENTION cdn-budget: month-to-date cost $2.30 is over the $2.00 monthly cap\n',
    );
  });

  it('refuses pricing that would keep the alarm silently green', async () => {
    const dir = await scratch();
    const lines = output();
    const report = ['report', '--target-dir', join(dir, 'cdn'), '--cap-usd', '5'];
    expect(await runAssetCdnCli(report, new Date())).toBe(1);
    expect(lines.at(-1)).toContain('--cap-usd needs --pricing');
    expect(await runAssetCdnCli([...report, '--pricing', '{"egresPerGb":0.01}'], new Date())).toBe(1);
    expect(lines.at(-1)).toContain('unknown field egresPerGb');
    expect(await runAssetCdnCli([...report, '--pricing', '{"egressPerGb":"0.01"}'], new Date())).toBe(1);
    expect(lines.at(-1)).toContain('egressPerGb must be a non-negative number');
  });

  it('prints n/a for usage the provider does not expose and applies the monthly minimum', async () => {
    const dir = await scratch();
    const lines = output();
    expect(
      await runAssetCdnCli(
        ['report', '--target-dir', join(dir, 'cdn'), '--pricing', '{"minimumMonthly":1}'],
        new Date('2026-12-01T00:00:00Z'),
      ),
    ).toBe(0);
    expect(lines[0]).toContain('objects=0 egress_24h=n/a requests_24h=n/a cost_mtd=$1.00');
  });
});
