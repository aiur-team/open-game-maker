import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

it('keeps thumbnails for consecutive confirmed imports before catalogue publication', async () => {
  const home = tempDir('taxonomy-intake-');
  const root = join(home, 'library');
  const input = join(home, 'source');
  const catalogue = join(root, 'catalog.json');
  const packs = ['thumbnail-test', 'thumbnail-test-two'];
  const options = { cwd: home, home, env: { OGM_ASSETS_ROOT: root } };
  try {
    await mkdir(input);
    await mkdir(root);
    await writeFile(catalogue, '{"packs":[]}');
    for (const [name, background] of [
      ['lantern', '#bf452c'],
      ['bench', '#eb8334'],
      ['chair', '#9c6436'],
      ['table', '#631c28'],
    ] as const) {
      await sharp({ create: { width: 24, height: 24, channels: 3, background } })
        .png()
        .toFile(join(input, `${name}.png`));
    }
    for (const id of packs) {
      const imported = await gm(
        ['packs', 'import', input, '--id', id, '--version', '1', '--license', 'CC0-1.0', '--json'],
        options,
      );
      expect(imported.code, imported.err.join('\n')).toBe(0);
      expect(JSON.parse(imported.out[0])).toMatchObject({ status: 'imported', cards: 4 });
      expect(JSON.parse(imported.out[0])).not.toHaveProperty('thumbnail_error');
    }
    const thumbnailRoot = join(root, 'private/catalogue-thumbnails/taxonomy-v1');
    const manifest = JSON.parse(await readFile(join(thumbnailRoot, 'manifest.json'), 'utf8')) as {
      nodes: Record<string, { kind: string; assetIds: string[]; digest2x: string }>;
    };
    for (const id of packs) {
      const entry = Object.entries(manifest.nodes).find(([key]) => (JSON.parse(key) as string[]).at(-1) === id)?.[1];
      expect(entry).toMatchObject({ kind: 'grid' });
      expect(entry?.assetIds).toHaveLength(4);
      expect(entry?.assetIds.every((assetId) => assetId.startsWith(`t1:${id}/`))).toBe(true);
      const { data, info } = await sharp(join(thumbnailRoot, `${entry!.digest2x}.webp`))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info).toMatchObject({ width: 512, height: 512, channels: 4 });
      const alpha = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3];
      expect([alpha(128, 128), alpha(384, 128), alpha(128, 384), alpha(384, 384)]).toEqual([255, 255, 255, 255]);
      expect(alpha(256, 256)).toBe(0);
    }
    const before = (await readdir(thumbnailRoot, { recursive: true })).filter((path) => path.endsWith('.webp'));
    expect(before.length).toBeGreaterThanOrEqual(2);

    const beforePublication = await gm(['packs', 'thumbnails', '--json'], options);
    expect(beforePublication.code, beforePublication.err.join('\n')).toBe(0);
    expect(JSON.parse(await readFile(join(thumbnailRoot, 'manifest.json'), 'utf8'))).toEqual(manifest);

    await writeFile(
      catalogue,
      JSON.stringify({ packs: packs.map((id) => ({ id, version: '1', license: 'CC0-1.0' })) }),
    );
    const backfill = await gm(['packs', 'thumbnails', '--json'], options);
    expect(backfill.code, backfill.err.join('\n')).toBe(0);
    expect(JSON.parse(backfill.out[0]).reused).toBeGreaterThan(0);
    const after = (await readdir(thumbnailRoot, { recursive: true })).filter((path) => path.endsWith('.webp'));
    expect(after.sort()).toEqual(before.sort());
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('starts the backfill in the provisioned user systemd scope', async () => {
  const home = tempDir('taxonomy-slice-');
  const runtime = join(home, 'runtime');
  try {
    await mkdir(join(runtime, 'systemd'), { recursive: true });
    await writeFile(join(runtime, 'systemd/private'), '');
    await writeFile(join(home, 'catalog.json'), '{"packs":[]}');
    await writeFile(
      join(home, 'systemd-run'),
      '#!/bin/sh\n[ "$1 $2 $3 $4 $5" = "--user --scope --slice=ogm-heavy.slice --quiet --" ] || exit 1\nshift 5\nexec "$@"\n',
      { mode: 0o700 },
    );
    vi.stubEnv('PATH', `${home}:${process.env.PATH}`);
    const result = await gm(['packs', 'thumbnails', '--json'], {
      cwd: home,
      home,
      env: { OGM_ASSETS_ROOT: home, XDG_RUNTIME_DIR: runtime },
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0])).toMatchObject({ nodes: 0, reused: 0 });
    // A failed systemd launch must surface the error rather than run directly.
    await writeFile(join(home, 'systemd-run'), '#!/bin/sh\nexit 42\n');
    await expect(
      gm(['packs', 'thumbnails', '--json'], {
        cwd: home,
        home,
        env: { OGM_ASSETS_ROOT: home, XDG_RUNTIME_DIR: runtime },
      }),
    ).rejects.toMatchObject({ code: 42 });
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
