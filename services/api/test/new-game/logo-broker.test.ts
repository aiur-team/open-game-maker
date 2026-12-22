import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import {
  enqueueLogoRequest,
  logoLookDirection,
  logoLookReferences,
  readLogoOptions,
} from '../../src/new-game/logo-broker.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, readFile: vi.fn(fs.readFile), rename: vi.fn(fs.rename) };
});

const fixture = new URL(
  '../../../../packages/asset-cards/test/fixtures/library/packs/kenney-mini-dungeon/',
  import.meta.url,
);

it('uses the approved new looks and recognizes a previously saved Simple low poly direction', () => {
  expect(logoLookDirection('stylized-3d')).toMatch(/^Stylized 3D,/);
  expect(logoLookDirection('photoreal')).toMatch(/^Realistic 3D,/);
  expect(logoLookDirection('simple-low-poly')).toBe(logoLookDirection('detailed-low-poly'));
});

it('allows text-only generation when the configured library has no packs directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-logo-refs-'));
  try {
    expect(await logoLookReferences(root, 'kenney-colormap')).toEqual({ paths: [], cards: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('excludes quarantined or rejected assets and assets from rejected collections', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-logo-refs-'));
  try {
    const [collection, asset] = await Promise.all([
      readFile(new URL('collection.card.json', fixture), 'utf8'),
      readFile(new URL('cards/wall.card.json', fixture), 'utf8'),
    ]);
    for (const [pack, collectionStatus, assetStatuses] of [
      ['kenney-mini-dungeon', 'tagged', ['tagged', 'quarantined', 'rejected']],
      ['kenney-mini-characters', 'rejected', ['tagged']],
    ] as const) {
      const directory = join(root, 'packs', pack);
      await mkdir(join(directory, 'cards'), { recursive: true });
      await writeFile(
        join(directory, 'collection.card.json'),
        JSON.stringify({
          ...JSON.parse(collection.replaceAll('kenney-mini-dungeon', pack)),
          status: collectionStatus,
        }),
      );
      await writeFile(join(directory, 'icon.png'), 'synthetic collection image');
      for (const status of assetStatuses) {
        const image = `wall-${status}.png`;
        await writeFile(
          join(directory, 'cards', `${status}.card.json`),
          JSON.stringify({
            ...JSON.parse(asset.replaceAll('kenney-mini-dungeon', pack).replace('/wall@', `/wall-${status}@`)),
            status,
            previews: { thumb: `packs/${pack}/${image}` },
          }),
        );
        await writeFile(join(directory, image), 'synthetic asset image');
      }
    }
    const activePack = join(await realpath(root), 'packs', 'kenney-mini-dungeon');
    const references = await logoLookReferences(root, 'kenney-colormap');
    expect(references.paths).toEqual([join(activePack, 'icon.png'), join(activePack, 'wall-tagged.png')]);
    const sourcePaths = [
      'packs/kenney-mini-dungeon/collection.card.json',
      'packs/kenney-mini-dungeon/cards/tagged.card.json',
    ];
    expect(references.cards).toEqual(
      await Promise.all(
        sourcePaths.map(async (path) => ({
          path,
          sha256: createHash('sha256')
            .update(await readFile(join(root, path)))
            .digest('hex'),
        })),
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('uses later packs in the selected look when an earlier pack cannot be read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-logo-refs-'));
  try {
    const collection = await readFile(new URL('collection.card.json', fixture), 'utf8');
    const unavailablePack = join(root, 'packs', 'kenney-mini-dungeon');
    await mkdir(unavailablePack, { recursive: true });
    await symlink('missing.card.json', join(unavailablePack, 'collection.card.json'));
    const laterPacks = ['kenney-fantasy-town-kit', 'kenney-graveyard-kit'];
    for (const pack of laterPacks) {
      const directory = join(root, 'packs', pack);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'collection.card.json'), collection.replaceAll('kenney-mini-dungeon', pack));
      await writeFile(join(directory, 'icon.png'), 'synthetic collection image');
    }
    const packsRoot = join(await realpath(root), 'packs');
    expect((await logoLookReferences(root, 'kenney-colormap')).paths).toEqual(
      laterPacks.map((pack) => join(packsRoot, pack, 'icon.png')),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  {
    title: 'an explicit asset restriction',
    collectionProcessing: 'any',
    assetProcessing: 'local-only',
    keepCover: true,
  },
  { title: 'an explicit collection restriction', collectionProcessing: 'local-only', assetProcessing: 'any' },
  { title: 'an inherited vendor license restriction', license: 'LicenseRef-kevin-owned' },
])('excludes references with $title', async ({ collectionProcessing, assetProcessing, license, keepCover }) => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-logo-refs-'));
  try {
    const pack = 'kenney-mini-dungeon';
    const directory = join(root, 'packs', pack);
    const original = JSON.parse(await readFile(new URL('collection.card.json', fixture), 'utf8'));
    const collection = {
      ...original,
      license: license ?? original.license,
      rights: { ...original.rights, processing: collectionProcessing },
    };
    const asset = {
      ...JSON.parse(await readFile(new URL('cards/wall.card.json', fixture), 'utf8')),
      ...(assetProcessing ? { rights: { ...original.rights, processing: assetProcessing } } : {}),
      previews: { thumb: `packs/${pack}/wall.png` },
    };
    await mkdir(join(directory, 'cards'), { recursive: true });
    await writeFile(join(directory, 'collection.card.json'), JSON.stringify(collection));
    await writeFile(join(directory, 'cards/wall.card.json'), JSON.stringify(asset));
    await writeFile(join(directory, 'icon.png'), 'synthetic collection image');
    await writeFile(join(directory, 'wall.png'), 'synthetic asset image');
    const references = await logoLookReferences(root, 'kenney-colormap');
    expect(references.paths).toEqual(keepCover ? [join(await realpath(directory), 'icon.png')] : []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('allows a symlinked packs root but keeps each reference in its own pack', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-logo-refs-'));
  try {
    const pack = 'kenney-mini-dungeon';
    const packRoot = join(root, 'media');
    const directory = join(packRoot, pack);
    const otherPack = join(packRoot, 'other-pack');
    const collection = await readFile(new URL('collection.card.json', fixture), 'utf8');
    const asset = {
      ...JSON.parse(await readFile(new URL('cards/wall.card.json', fixture), 'utf8')),
      previews: { thumb: `packs/${pack}/linked/wall.png` },
    };
    await mkdir(join(directory, 'cards'), { recursive: true });
    await mkdir(otherPack);
    await symlink(packRoot, join(root, 'packs'), 'dir');
    await symlink(otherPack, join(directory, 'linked'), 'dir');
    await writeFile(join(directory, 'collection.card.json'), collection);
    await writeFile(join(directory, 'cards/wall.card.json'), JSON.stringify(asset));
    await writeFile(join(directory, 'icon.png'), 'synthetic collection image');
    await writeFile(join(otherPack, 'wall.png'), 'synthetic asset image');
    expect((await logoLookReferences(root, 'kenney-colormap')).paths).toEqual([
      join(await realpath(directory), 'icon.png'),
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('accepts whole logos one image at a time and rejects artwork cut off at the edge', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'ogm-logo-options-'));
  try {
    const done = join(workspace, '.gm-mock', 'done');
    const output = join(workspace, '.gm-mock', 'new-game-logos');
    await Promise.all([mkdir(done, { recursive: true }), mkdir(output, { recursive: true })]);
    const logo = await sharp({ create: { width: 64, height: 64, channels: 4, background: 'red' } })
      .png()
      .toBuffer();
    const writeLogo = (index: number, left: number) =>
      sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } })
        .composite([{ input: logo, left, top: 32 }])
        .png()
        .toFile(join(output, `logo-${index}.png`));

    await writeLogo(0, 32);
    expect(await readLogoOptions(workspace, 'logo')).toMatchObject({ state: 'pending', images: [expect.any(Buffer)] });
    vi.mocked(readFile).mockRejectedValueOnce(Object.assign(new Error('Temporary I/O error'), { code: 'EIO' }));
    expect((await readLogoOptions(workspace, 'logo')).state).toBe('pending');
    await writeLogo(1, 64);
    await writeFile(join(done, 'logo.json'), JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }));
    const ready = await readLogoOptions(workspace, 'logo');
    expect(ready.state === 'ready' && ready.images).toHaveLength(1);
    await writeLogo(0, 64);
    expect(await readLogoOptions(workspace, 'logo')).toEqual({ state: 'failed', reason: 'invalid_image' });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

it('leaves neither the upload nor a partial request behind when queueing fails', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'ogm-logo-enqueue-'));
  try {
    vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error('No space left'), { code: 'ENOSPC' }));
    const request = {
      id: 'logo',
      title: 'Lantern Bay',
      direction: {},
      references: { paths: [], cards: [] },
      upload: Buffer.from('png'),
      expiresAt: Date.now() + 60_000,
    };
    await expect(enqueueLogoRequest(workspace, request)).rejects.toThrow('No space left');
    // The broker deletes an upload only with its claim, so an unqueued one would stay forever.
    expect(await readdir(join(workspace, '.gm-mock', 'uploads'))).toEqual([]);
    expect(await readdir(join(workspace, '.gm-mock', 'requests'))).toEqual([]);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
