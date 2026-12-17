import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runAssetCdnCli } from '../src/cli.js';
import { FsCdnTarget, publishBuildObjects } from '../src/index.js';
import { scratch, writeBuild } from './helpers.js';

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
    db.exec('CREATE TABLE builds (id TEXT, artifact TEXT, artifact_path TEXT)');
    db.prepare('INSERT INTO builds VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)').run(
      ...['b_live', 'present', live, 'b_old', 'gc', collected, 'b_gone', 'present', join(dir, 'missing')],
    );
    db.close();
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
    expect(doomed).toHaveLength(1);
    expect(lines.filter((line) => line.startsWith('delete '))).toEqual([expect.stringContaining(doomed[0]![0])]);
    expect(lines.at(-1)).toBe('CDN GC dry run: 3 stored, 1 would be deleted, grace 14 days');
    expect(await store.head(doomed[0]![0])).not.toBeNull();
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
      'CDN storage at=2026-12-17T10:00:00.000Z stored=0.000 GB objects=1 egress_24h=5000000000 bytes requests_24h=1200 cost_mtd=$2.30',
    ]);
    await expect(readFile(attention, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    expect(await runAssetCdnCli([...args, '--cap-usd', '2'], now)).toBe(0);
    expect(lines.at(-1)).toBe('HS_ATTENTION cdn-budget: month-to-date cost $2.30 is over the $2.00 monthly cap');
    expect(await readFile(attention, 'utf8')).toBe(
      '- 10:00Z HS_ATTENTION cdn-budget: month-to-date cost $2.30 is over the $2.00 monthly cap\n',
    );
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
