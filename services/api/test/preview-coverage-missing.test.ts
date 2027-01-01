import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadCatalog } from '@ogm/asset-cards';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { previewCoverage } from '../src/catalog/preview-coverage.js';

const SCRIPT = fileURLToPath(new URL('../../../scripts/assets/catalogue_previews.py', import.meta.url));

/** What `preview-coverage-report.js <root> --missing` prints. It runs on import, like the command does. */
async function missingList(root: string): Promise<string> {
  const argv = process.argv;
  let printed = '';
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    printed += String(text);
    return true;
  });
  try {
    process.argv = [argv[0]!, 'preview-coverage-report.js', root, '--missing'];
    await import('../src/catalog/preview-coverage-report.js');
  } finally {
    process.argv = argv;
    stdout.mockRestore();
  }
  return printed;
}

// #3455: the backfill works from the report's own list, so "missing" cannot mean two things.
it('lists each asset without a preview for the backfill, until its drawing is published', async () => {
  const root = mkdtempSync(join(tmpdir(), 'coverage-missing-'));
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  try {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'teal' } })
      .png()
      .toBuffer();
    const source = 'packs/demo/v1/extracted/Props/Rock.fbx';
    const rights = { uses: ['in-game'], audience: 'public', redistribution: 'in-build' };
    write(source, 'model');
    write('packs/demo/v1/extracted/Props/Rock_Color.png', png);
    write('packs/demo/pack.json', JSON.stringify({ versions: { v1: { usage_rights: rights } } }));
    write('catalog.json', JSON.stringify({ packs: [{ id: 'demo', title: 'Demo', version: 'v1', card: null }] }));

    const list = await missingList(root);
    expect(
      list
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([{ id: expect.stringMatching(/^t1:demo\/file-[0-9a-f]{24}@v1$/), kind: 'model', pack: 'demo', source }]);

    // The drawing itself needs a browser; publishing it does not.
    write('packs/demo/thumbnails/props/rock.png', png);
    write('missing.jsonl', list);
    execFileSync('python3', ['-I', SCRIPT, join(root, 'missing.jsonl'), '--root', root], { stdio: 'pipe' });
    const { rows } = await previewCoverage(root, await loadCatalog(root));
    expect(rows.find(({ kind }) => kind === 'model')).toMatchObject({ assets: 1, onView: 1, missing: 0 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
