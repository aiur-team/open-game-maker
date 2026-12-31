import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { LayoutRow } from '@ogm/asset-cards';
import type { AssetManifest, CachePlan } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { assetBudgetReports } from '../src/commands/build/assets/budget-reports.js';
import { layoutLine } from '../src/maps/rows.js';
import { tempDir } from './helpers.js';

describe('board map texture allowance', () => {
  const exceeded = async (phase: string, map: object, gpuTexMB = 15) => {
    const cwd = tempDir('gm-board-budget-');
    writeFileSync(join(cwd, 'gm.manifest.json'), JSON.stringify({ assetBudgets: { lazy: { map } } }));
    const manifest = { assets: { board: { phase, file: { '*': '/a/board.webp' } } } } as unknown as AssetManifest;
    const details = { '/a/board.webp': { bytes: 400_000, gpuTexMB, maxTexture: 2_024, decoders: [] } };
    const reports = await assetBudgetReports(
      cwd,
      ['mobile'],
      manifest,
      { entries: [] } as unknown as CachePlan,
      details,
    );
    return reports.flatMap((report) => report.exceeded.map((item) => item.metric));
  };

  it('lets a game load a 2048 px map after boot, and only where it says so', async () => {
    expect(await exceeded('lazy:map', { maxTexture: 2_048 })).toEqual([]);
    expect(await exceeded('lazy:map', {})).toEqual(['maxTexture']);
    expect(await exceeded('boot', { maxTexture: 2_048 })).toEqual(['maxTexture']);
  });

  it('still checks the memory of the whole group and the largest allowance', async () => {
    expect(await exceeded('lazy:map', { maxTexture: 2_048 }, 101)).toEqual(['gpuTexMB']);
    await expect(exceeded('lazy:map', { maxTexture: 8_192 })).rejects.toThrow('maximum 2048 px');
  });
});

describe('maps search grid', () => {
  const row = { id: 'map', resource: 'map', features: [], grid: 'square', cell_px: 50 } as unknown as LayoutRow;

  it('shows columns and rows only when both are known', () => {
    expect(layoutLine({ ...row, cols: 36, rows: 48, cell_px: 140 })).toContain('  square:36x48@140  ');
    expect(layoutLine({ ...row, cols: null, rows: null })).toContain('  square@50  ');
  });
});
