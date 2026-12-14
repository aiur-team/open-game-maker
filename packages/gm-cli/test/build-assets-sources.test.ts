import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import AdmZip from 'adm-zip';
import sharp from 'sharp';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import { SHEET, preparedLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const SHEET_FILE = 'packs/kenney-mini-dungeon/2.0/extracted/Spritesheets/character-sheet.png';
const DOOR = 't3:coin-hop/image/door';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function png(width: number, height: number, red: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: { r: red, g: 40, b: 90, alpha: 1 } } })
    .png()
    .toBuffer();
}

/** The fixture library with a real PNG behind the sheet card, so `gm build assets` can encode it. */
async function libraryWithSheet(): Promise<string> {
  const root = preparedLibrary();
  writeFileSync(join(root, SHEET_FILE), await png(16, 8, 200));
  return root;
}

async function useSheet(cwd: string, root: string, ...extra: string[]): Promise<void> {
  const used = await gm(['assets', 'use', SHEET, ...extra, '--family', 'chunky-low-poly', '--pov', 'iso'], {
    cwd,
    env: { OGM_ASSETS_ROOT: root },
  });
  expect(used).toEqual({ code: 0, out: [], err: [] });
}

async function addBlobEntry(cwd: string, blobs: string, redistribution: 'free' | 'none' = 'free'): Promise<void> {
  const bytes = await png(4, 4, 10);
  mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
  writeFileSync(join(blobs, 'blobs/sha256', sha256(bytes)), bytes);
  const path = join(cwd, 'assets.lock.json');
  const lock = JSON.parse(readFileSync(path, 'utf8')) as AssetsLock;
  lock.assets.push({
    id: DOOR,
    sha256: sha256(bytes),
    path: 'image/door.png',
    source: 'blob',
    license: 'LicenseRef-made-by-agent',
    rights: {
      uses: ['in-game'],
      audience: redistribution === 'none' ? 'private' : 'public',
      redistribution,
      attribution: null,
    },
    credit: {
      pack: 'coin-hop:made',
      title: 'Made for this game',
      licenseSource: 'Created for this game',
      attribution: 'none required',
      source: { label: 'agent-generated' },
    },
    added: '2026-11-02',
  });
  lock.assets.sort((left, right) => left.id.localeCompare(right.id));
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
}

function manifest(cwd: string): string {
  return readFileSync(join(cwd, 'public/assets/manifest.json'), 'utf8');
}

describe('gm build assets sources', () => {
  // D-ASSETS-REFERENCE done-when: dropping the repo copies changes nothing the game loads.
  it('builds the same manifest from a library reference as from a vendored copy, with no assets directory', async () => {
    const root = await libraryWithSheet();
    const referenced = tempDir('gm-build-library-');
    const vendored = tempDir('gm-build-vendored-');
    await useSheet(referenced, root);
    await useSheet(vendored, root, '--vendor');

    const fromLibrary = await gm(['build', 'assets', '--no-cache'], {
      cwd: referenced,
      env: { OGM_ASSETS_ROOT: root },
    });
    const fromRepo = await gm(['build', 'assets', '--no-cache'], { cwd: vendored, env: { OGM_ASSETS_ROOT: root } });

    expect(fromLibrary.code).toBe(0);
    expect(fromRepo.code).toBe(0);
    expect(existsSync(join(referenced, 'assets'))).toBe(false);
    expect(existsSync(join(vendored, 'assets'))).toBe(true);
    expect(JSON.parse(manifest(referenced))).toMatchObject({ assets: { [SHEET]: expect.any(Object) } });
    expect(manifest(referenced)).toBe(manifest(vendored));
  });

  it('builds a tier-3 entry from the blob store by sha', async () => {
    const root = await libraryWithSheet();
    const blobs = tempDir('gm-build-blobs-');
    const cwd = tempDir('gm-build-blob-');
    await useSheet(cwd, root);
    await addBlobEntry(cwd, blobs);

    const result = await gm(['build', 'assets', '--no-cache'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobs },
    });

    expect(result.code).toBe(0);
    expect(Object.keys((JSON.parse(manifest(cwd)) as { assets: object }).assets).sort()).toEqual([SHEET, DOOR].sort());
  });

  /* #2141: a private family game builds a sprite whose pack forbids redistribution; a public one refuses it by id. */
  it('builds an asset whose pack forbids redistribution only for a private game', async () => {
    const blobs = tempDir('gm-build-blobs-');
    const cwd = tempDir('gm-build-family-');
    writeFileSync(
      join(cwd, 'assets.lock.json'),
      `${JSON.stringify({ version: 1, family: 'chunky-low-poly', pov: 'iso', audience: 'public', assets: [] })}\n`,
    );
    await addBlobEntry(cwd, blobs, 'none');
    const refused = await gm(['build', 'assets', '--no-cache'], { cwd, env: { OGM_BLOB_ROOT: blobs } });
    expect(refused.code).not.toBe(0);
    expect(refused.err.join('\n')).toContain(`${DOOR}: redistribution none cannot enter a public game's lock`);

    const path = join(cwd, 'assets.lock.json');
    writeFileSync(
      path,
      `${JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), audience: 'private' }, null, 2)}\n`,
    );
    const built = await gm(['build', 'assets', '--no-cache'], { cwd, env: { OGM_BLOB_ROOT: blobs } });
    expect(built.code).toBe(0);
    expect(Object.keys((JSON.parse(manifest(cwd)) as { assets: object }).assets)).toEqual([DOOR]);
  });

  /* #2193: "16-bit victory" was refused for Goblin Cellar, whose lock names no audience. Usable, never exportable. */
  it('uses and builds an owned no-redistribution card that export still leaves out', async () => {
    const root = await libraryWithSheet();
    const path = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
    const collection = JSON.parse(readFileSync(path, 'utf8')) as {
      rights: { audience: string; redistribution: string; basis: Array<{ audience: string; redistribution: string }> };
    };
    for (const grant of [collection.rights, ...collection.rights.basis]) {
      grant.audience = 'private';
      grant.redistribution = 'none';
    }
    writeFileSync(path, JSON.stringify(collection));
    rmSync(join(root, 'index'), { recursive: true, force: true });
    const cwd = tempDir('gm-build-owned-');
    const env = { OGM_ASSETS_ROOT: root };

    await useSheet(cwd, root);
    const lock = JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')) as AssetsLock;
    expect(lock.audience).toBeUndefined();
    expect(lock.assets[0]).toMatchObject({
      license: 'CC0-1.0',
      rights: { audience: 'private', redistribution: 'none' },
      source: 'library',
    });
    expect((await gm(['build', 'assets', '--no-cache'], { cwd, env })).code).toBe(0);
    expect(Object.keys((JSON.parse(manifest(cwd)) as { assets: object }).assets)).toEqual([SHEET]);

    const exported = await gm(['assets', 'export', '--used', '--out', 'out.zip'], { cwd, env });
    expect(exported.err.join('\n')).toContain(`left out ${SHEET} (redistribution is none)`);
    const names = new AdmZip(join(cwd, 'out.zip')).getEntries().map((entry) => entry.entryName);
    expect(names.some((name) => name.endsWith('character-sheet.png'))).toBe(false);
    const vendored = await gm(['assets', 'vendor', SHEET], { cwd, env });
    expect(vendored.code).not.toBe(0);
  });

  it('fails only the asset whose library file is missing, by id, with the command that restores it', async () => {
    const root = await libraryWithSheet();
    const blobs = tempDir('gm-build-blobs-');
    const cwd = tempDir('gm-build-missing-');
    await useSheet(cwd, root);
    await addBlobEntry(cwd, blobs);
    rmSync(join(root, SHEET_FILE));

    const result = await gm(['build', 'assets', '--json', '--no-cache'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobs },
    });

    expect(result.code).toBe(1);
    const report = JSON.parse(result.out[0]!) as { failures: Array<{ id: string; message: string }> };
    expect(report.failures).toEqual([
      {
        id: SHEET,
        message:
          'Spritesheets/character-sheet.png is missing from the library source. Try: gm packs import <drop> --id kenney-mini-dungeon',
      },
    ]);
    /* The blob asset still built: its tier files are on disk even though the manifest is withheld. */
    expect(readdirSync(join(cwd, 'public/a')).some((name) => /^[0-9a-f]{64}\.webp$/.test(name))).toBe(true);
  });

  /* #2102: a carding job kept the shared index stale, so every game build rebuilt it behind one host lock and timed out. */
  it('builds a library game without waiting on the library index lock while a card is newer than the index', async () => {
    expect(spawnSync('flock', ['--version']).status).toBe(0);
    const root = await libraryWithSheet();
    const vendored = tempDir('gm-build-lock-vendored-');
    const referenced = tempDir('gm-build-lock-referenced-');
    await useSheet(vendored, root, '--vendor');
    await useSheet(referenced, root);
    const index = join(root, 'index/cards.index.json');
    const written = statSync(index).mtimeMs;
    const later = new Date(written + 60_000);
    utimesSync(join(root, 'packs/kenney-mini-dungeon/cards/character-sheet.card.json'), later, later);

    const holder = spawn('flock', [join(root, 'index/.cards.index.lock'), 'sh', '-c', 'echo held; sleep 120'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true,
    });
    /* Runs even when the test times out, so a hung build never leaves the lock held. */
    onTestFinished(() => process.kill(-holder.pid!));
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    for (const cwd of [vendored, referenced]) {
      const result = await gm(['build', 'assets', '--no-cache'], { cwd, env: { OGM_ASSETS_ROOT: root } });
      expect(result.code).toBe(0);
      expect(JSON.parse(manifest(cwd))).toMatchObject({ assets: { [SHEET]: expect.any(Object) } });
    }
    /* The build read only its own pack; the library-wide index is left for the next full reader to refresh. */
    expect(statSync(index).mtimeMs).toBe(written);
  }, 30_000);
});
