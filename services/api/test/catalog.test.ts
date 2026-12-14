import {
  cpSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, carryPreviewBlobs, loadFamilies, readPreviewBlobs, writeIndex } from '@ogm/asset-cards';
import { styleShowcaseSchema } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { isPublicCatalogThumbnail } from '../src/blobs/catalog-access.js';
import { blobRoutes } from '../src/blobs/routes.js';
import { catalogRoutes, prefix, setRequiresPrivateRepository, type StyleFamilyApi } from '../src/catalog/routes.js';
import { staleCache } from '../src/catalog/stale-cache.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const FIXTURE = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const CREATOR = {
  kind: 'user' as const,
  userId: 'u_catalog_creator',
  email: 'catalog@example.test',
  displayName: 'Catalog Creator',
  platformRole: 'none' as const,
  capability: 'creator' as const,
};

/** A writable fixture library; `thumbs` records imported thumb blobs on index entries the way OGM-067 does. */
async function library(
  thumbs: Record<string, { hash: string; visibility?: string }> = {},
  publicPacks: string[] = [],
  generatedPacks: string[] = [],
  metadata: Record<
    string,
    {
      cameras?: string[];
      settings?: string[];
      status?: string;
      noInGame?: boolean;
      tagged?: { pov_fit?: string[]; settings?: string[] };
    }
  > = {},
): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'ogm-api-catalog-'));
  cpSync(FIXTURE, root, { recursive: true });
  const publicTemplate = JSON.parse(
    readFileSync(join(root, 'packs', 'kenney-mini-dungeon', 'collection.card.json'), 'utf8'),
  );
  for (const pack of publicPacks) {
    if (pack === 'kenney-mini-dungeon' || pack === 'synty-polygon-goblin-war-camp') continue;
    const directory = join(root, 'packs', pack);
    mkdirSync(directory, { recursive: true });
    const card = { ...publicTemplate, id: `t1:${pack}@fixture`, title: `${pack} fixture` };
    writeFileSync(join(directory, 'collection.card.json'), JSON.stringify(card));
  }
  const index = await buildIndex(root);
  for (const [pack, { hash, visibility }] of Object.entries(thumbs)) {
    const card = Object.values(index.collections).find((c) => c.id.startsWith(`t1:${pack}@`));
    if (!card) throw new Error(`no fixture collection ${pack}`);
    Object.assign(card, {
      previews: { ...card.previews, blob: { thumb: hash } },
      ...(visibility ? { visibility } : {}),
    });
  }
  for (const pack of generatedPacks) {
    const card = Object.values(index.collections).find((candidate) => candidate.id.startsWith(`t1:${pack}@`));
    if (!card) throw new Error(`no fixture collection ${pack}`);
    card.generation = { method: 'ai', tool: 'fixture generator' };
  }
  for (const [pack, fields] of Object.entries(metadata)) {
    const card = Object.values(index.collections).find((candidate) => candidate.id.startsWith(`t1:${pack}@`));
    if (!card) throw new Error(`no fixture collection ${pack}`);
    const { noInGame, tagged, ...cardFields } = fields;
    Object.assign(card, cardFields);
    if (tagged) Object.assign(card.resolved, tagged);
    if (noInGame) card.resolved.rights.uses = card.resolved.rights.uses.filter((use) => use !== 'in-game');
  }
  await writeIndex(root, index);
  return root;
}

async function libraryWithShowcase(): Promise<string> {
  const root = await library();
  const showcase = join(root, 'sets', 'smallscaleint', 'showcase');
  const media = join(showcase, 'out', 'media');
  mkdirSync(media, { recursive: true });
  writeFileSync(
    join(showcase, 'sequence.json'),
    JSON.stringify({
      stops: [
        { tile: 'fantasy', sheet: 'fantasy', seconds: 7.5 },
        { tile: 'modern-zombie', sheet: 'modern-zombie', seconds: 4 },
      ],
    }),
  );
  writeFileSync(join(media, 'showcase.tiles-row.720.mp4'), new Uint8Array([0, 1, 2, 3, 4, 5]));
  writeFileSync(join(media, 'showcase.sheets.720.mp4'), new Uint8Array([6, 7, 8, 9]));
  writeFileSync(join(media, '1-fantasy.tile.256.gif'), new Uint8Array([10, 11]));
  writeFileSync(join(media, '1-fantasy.sheet.256.gif'), new Uint8Array([12, 13]));
  writeFileSync(join(media, '2-modern-zombie.tile.256.gif'), new Uint8Array([14, 15]));
  writeFileSync(join(media, '2-modern-zombie.sheet.256.gif'), new Uint8Array([16, 17]));
  return root;
}

const v5Media = (id: string, kind: 'region' | 'sheet') => ({
  mp4: `${id}.${kind}.720.mp4`,
  gif: `${id}.${kind}.256.gif`,
  poster: `${id}.${kind}.poster.png`,
});

async function libraryWithV5Showcase(): Promise<string> {
  const root = await libraryWithShowcase();
  const showcase = join(root, 'sets', 'smallscaleint', 'showcase');
  const mediaRoot = join(showcase, 'out', 'media');
  const ids = [
    '1-fantasy',
    '2-desert',
    '3-dinosaurs',
    '4-town',
    '5-modern-zombie',
    '6-zombie-city',
    '7-interior',
    '8-graveyard',
  ];
  const stops = ids.map((id, index) => ({
    id,
    label: index === 0 ? 'Portal glade ambush' : `V5 scene ${index + 1}`,
    seconds: 3.75,
    ...(index === 1 ? { startSeconds: 3.75 } : {}),
    region: v5Media(id, 'region'),
    sheet: v5Media(id, 'sheet'),
  }));
  const outlineOptions = {
    id: 'outline-options',
    label: 'Outline options',
    seconds: 3.75,
    sheet: v5Media('outline-options', 'sheet'),
  };
  writeFileSync(
    join(mediaRoot, 'manifest.json'),
    JSON.stringify({
      schema: 'ogm.smallscaleint-showcase/5',
      version: 5,
      generatedFrom: 'fixture',
      stops,
      outlineOptions,
    }),
  );
  let value = 20;
  for (const entry of [...stops.flatMap((stop) => [stop.region, stop.sheet]), outlineOptions.sheet]) {
    for (const file of Object.values(entry)) writeFileSync(join(mediaRoot, file), new Uint8Array([value++]));
  }
  return root;
}

async function libraryWithMalformedV5Showcase(): Promise<string> {
  const root = await libraryWithShowcase();
  writeFileSync(
    join(root, 'sets', 'smallscaleint', 'showcase', 'out', 'media', 'manifest.json'),
    JSON.stringify({ schema: 'ogm.smallscaleint-showcase/5', stops: [] }),
  );
  return root;
}

async function libraryWithMissingV5Media(): Promise<string> {
  const root = await libraryWithV5Showcase();
  rmSync(join(root, 'sets', 'smallscaleint', 'showcase', 'out', 'media', '3-dinosaurs.region.720.mp4'));
  return root;
}

async function libraryWithEscapingShowcase(): Promise<string> {
  const root = await library();
  const showcase = join(root, 'sets', 'smallscaleint', 'showcase');
  const outside = join(root, 'sibling-showcase-media');
  mkdirSync(join(showcase, 'out'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(
    join(showcase, 'sequence.json'),
    JSON.stringify({ stops: [{ tile: 'fantasy', sheet: 'fantasy', seconds: 4 }] }),
  );
  writeFileSync(join(outside, 'showcase.tiles-row.720.mp4'), new Uint8Array([0, 1, 2]));
  symlinkSync(outside, join(showcase, 'out', 'media'), 'dir');
  return root;
}

function appWith(assetsRoot: string | undefined) {
  const deps = makeDeps();
  installUsers(deps, [CREATOR]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot }));
  return { app, deps };
}

const get = async (app: ReturnType<typeof appWith>['app'], headers: Record<string, string> = {}) =>
  app.request('/api/catalog/style-families', { headers });

const packOf = (families: StyleFamilyApi[], id: string) =>
  families
    .flatMap((family) => [...family.packs, ...family.sets.flatMap((set) => set.packs)])
    .find((pack) => pack.id === id);

const packsOfSet = (id: string) => {
  const set = loadFamilies()
    .flatMap((family) => family.sets)
    .find((candidate) => candidate.id === id);
  if (!set) throw new Error(`no style set ${id}`);
  return set.packs.map((pack) => pack.id);
};

describe('setRequiresPrivateRepository', () => {
  it('allows a set only when every pack resolves to a public SPDX license', () => {
    const licenses = new Map([
      ['terrain', 'CC0-1.0'],
      ['characters', 'kenney'],
    ]);

    expect(setRequiresPrivateRepository([...licenses.keys()], (pack) => licenses.get(pack))).toBe(false);
  });

  it('requires privacy for LicenseRef, unknown, and unresolved pack licenses', () => {
    expect(setRequiresPrivateRepository(['vendor'], () => 'LicenseRef-synty-personal')).toBe(true);
    expect(setRequiresPrivateRepository(['public-vendor'], () => 'ansimuz-free-commercial')).toBe(true);
    expect(setRequiresPrivateRepository(['unknown'], () => 'not-in-the-license-catalog')).toBe(true);
    expect(setRequiresPrivateRepository(['missing'], () => undefined)).toBe(true);
  });
});

describe('GET /api/catalog/style-families', () => {
  it('returns the previous response while its expired cache rebuilds', async () => {
    let finish!: (entry: { body: string; etag: string }) => void;
    const old = { body: '["old"]', etag: '"old"' };
    const build = vi
      .fn()
      .mockResolvedValueOnce(old)
      .mockImplementationOnce(
        () =>
          new Promise<{ body: string; etag: string }>((resolve) => {
            finish = resolve;
          }),
      );
    let version = 'one';
    const cache = staleCache(build, async () => version, 43_200_000);
    await cache.warm();
    const now = vi.spyOn(Date, 'now');
    try {
      version = 'two';
      const app = createApp(makeDeps());
      app.route(prefix, catalogRoutes({ styleCache: () => cache }));
      const response = await get(app);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(old.body);
      expect(response.headers.get('etag')).toBe(old.etag);
      expect(response.headers.get('cache-control')).toBe('public, max-age=0');
      expect(build).toHaveBeenCalledTimes(2);
      finish({ body: '["new"]', etag: '"new"' });
    } finally {
      now.mockRestore();
    }
  });

  it('exposes camera and setting metadata only for eligible packs', async () => {
    const root = await library({}, [...packsOfSet('kenney-tiny'), 'kenney-castle-kit', 'kenney-mini-forest'], [], {
      'kenney-mini-dungeon': { cameras: ['isometric', 'first-person'], settings: ['dungeon'] },
      'kenney-castle-kit': { cameras: ['isometric'], settings: ['castle'], status: 'quarantined' },
      'kenney-mini-forest': { cameras: ['side'], settings: ['forest'], noInGame: true },
    });
    const { app } = appWith(root);
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    expect(packOf(families, 'kenney-mini-dungeon')).toMatchObject({
      cameras: ['isometric', 'first-person'],
      settings: ['dungeon'],
    });
    expect(packOf(families, 'kenney-castle-kit')).not.toHaveProperty('cameras');
    expect(packOf(families, 'kenney-castle-kit')).not.toHaveProperty('settings');
    expect(packOf(families, 'kenney-mini-forest')).not.toHaveProperty('cameras');
  });

  it('falls back to the tagged pov fit and settings when the pack card has neither', async () => {
    const root = await library({}, packsOfSet('kenney-tiny'), [], {
      'kenney-mini-dungeon': { tagged: { pov_fit: ['iso', 'fps', 'orbit'], settings: ['fantasy', 'horror'] } },
    });
    const { app } = appWith(root);
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    expect(packOf(families, 'kenney-mini-dungeon')).toMatchObject({
      cameras: ['isometric', 'first-person'],
      settings: ['fantasy', 'horror'],
    });
  });

  it('omits cameras when the tagged pov fit names none of the five cameras', async () => {
    const root = await library({}, packsOfSet('kenney-tiny'), [], {
      'kenney-mini-dungeon': { tagged: { pov_fit: ['orbit', 'fixed'], settings: [] } },
    });
    const { app } = appWith(root);
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    expect(packOf(families, 'kenney-mini-dungeon')).not.toHaveProperty('cameras');
    expect(packOf(families, 'kenney-mini-dungeon')).not.toHaveProperty('settings');
  });

  it('is mounted by the route scan and needs no principal', async () => {
    const { app } = await makeApp();
    const response = await app.request('/api/catalog/style-families');
    expect(response.status).toBe(200);
    expect(((await response.json()) as StyleFamilyApi[]).length).toBe(8);
  });

  it('returns the registered families with Synty ones not offered, pack names from collection cards, and an ETag', async () => {
    const { app } = appWith(await library({}, packsOfSet('kenney-tiny')));
    const response = await get(app);
    expect(response.status).toBe(200);
    const families = (await response.json()) as StyleFamilyApi[];
    expect(families.map((f) => f.id)).toEqual([
      'chunky-low-poly',
      'detailed-low-poly',
      'simple-low-poly',
      'photoreal',
      'pixel-art',
      'flat-cartoon',
      'isometric-2d',
      'sketch',
    ]);
    const offered = Object.fromEntries(families.map((f) => [f.id, f.creationChoice]));
    expect(offered['detailed-low-poly']).toBe(false);
    expect(offered['simple-low-poly']).toBe(false);
    expect(offered['chunky-low-poly']).toBe(true);
    expect(packOf(families, 'kenney-mini-dungeon')).toEqual({
      id: 'kenney-mini-dungeon',
      name: 'Mini Dungeon (Kenney)',
      thumbnailId: null,
      thumbnailUrl: null,
      aiGenerated: false,
      tags: [],
      cameras: ['isometric', 'top-down', 'third-person'],
      settings: ['fantasy', 'medieval'],
    });
    expect(packOf(families, 'kenney-castle-kit')?.name).toBe('kenney-castle-kit');
    const tiny = families.find((family) => family.id === 'pixel-art')?.sets.find((set) => set.id === 'kenney-tiny');
    expect(tiny?.requiresPrivateRepository).toBe(false);
    const polygon = families
      .find((family) => family.id === 'detailed-low-poly')
      ?.sets.find((set) => set.id === 'synty-polygon');
    expect(polygon).toMatchObject({
      label: 'Synty POLYGON',
      vendors: ['synty'],
      traits: expect.objectContaining({ perspective: '3d' }),
      requiresPrivateRepository: true,
    });
    expect(polygon?.packs.map((pack) => pack.id)).toContain('synty-polygon-goblin-war-camp');
    expect(polygon?.packs.find((pack) => pack.id === 'synty-polygon-goblin-war-camp')?.thumbnailId).toBeNull();
    const smallscaleint = families
      .find((family) => family.id === 'isometric-2d')
      ?.sets.find((set) => set.id === 'smallscaleint');
    expect(smallscaleint).toBeDefined();
    expect(smallscaleint?.pickerFamilies).toEqual(['pixel-art']);
    expect(smallscaleint?.showcase).toBeUndefined();
    expect(smallscaleint).not.toHaveProperty('previews');
    expect(Object.keys(families[0]).sort()).toEqual(
      ['coverage', 'creationChoice', 'dimension', 'fidelity', 'id', 'label', 'packs', 'sets', 'views'].sort(),
    );

    const etag = response.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    const again = await get(app, { 'if-none-match': etag as string });
    expect(again.status).toBe(304);
  });

  it('returns the stable ID of a public collection thumb, and never a private one', async () => {
    const { deps } = appWith(undefined);
    const ref = await deps.blobStore.put(PNG, 'image/png');
    const root = await library({
      'kenney-mini-dungeon': { hash: ref.hash, visibility: 'library' },
      'synty-polygon-goblin-war-camp': { hash: ref.hash, visibility: 'library' },
    });
    const app = createApp(deps);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    installUsers(deps, [{ ...CREATOR }]);
    app.route(
      '/blobs',
      blobRoutes((hash) => isPublicCatalogThumbnail(hash, root)),
    );
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    expect(packOf(families, 'kenney-mini-dungeon')).toMatchObject({
      thumbnailId: ref.hash,
      thumbnailUrl: `/blobs/sha256/${ref.hash.slice(7)}`,
    });
    expect(packOf(families, 'synty-polygon-goblin-war-camp')?.thumbnailId).toBeNull();
    expect(await isPublicCatalogThumbnail(ref.hash, root)).toBe(true);
    expect(await isPublicCatalogThumbnail(`sha256:${'0'.repeat(64)}`, root)).toBe(false);
    const path = `/blobs/sha256/${ref.hash.slice(7)}`;
    expect((await app.request(path)).status).toBe(401);
    const image = await app.request(path, { headers: { ...asUser(CREATOR.userId), cookie: 'session=test' } });
    expect(image.status).toBe(200);
    expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(PNG);
  });

  it('keeps the catalog projection across days when the library has not changed', async () => {
    const { deps } = appWith(undefined);
    const ref = await deps.blobStore.put(PNG, 'image/png');
    const root = await library({ 'kenney-mini-dungeon': { hash: ref.hash, visibility: 'library' } });
    const app = createApp(deps);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const head = vi.spyOn(deps.blobStore, 'head');
    const now = vi.spyOn(Date, 'now');
    try {
      const first = await get(app);
      expect(first.status).toBe(200);
      await first.json();
      await new Promise<void>((resolve) => setImmediate(resolve));
      const calls = head.mock.calls.length;
      expect(calls).toBeGreaterThan(0);
      now.mockReturnValue(Date.now() + 2 * 24 * 60 * 60_000);
      const second = await get(app);
      expect(second.headers.get('etag')).toBe(first.headers.get('etag'));
      expect(head).toHaveBeenCalledTimes(calls);
      const sidecar = join(root, 'index', 'cards.ids.sqlite');
      const previousSidecar = `${sidecar}.previous`;
      const nextSidecar = `${sidecar}.next`;
      linkSync(sidecar, previousSidecar);
      const index = await buildIndex(root);
      carryPreviewBlobs(await readPreviewBlobs(root), index);
      const card = Object.values(index.collections).find((item) => item.id.startsWith('t1:kenney-mini-dungeon@'))!;
      card.title = 'Revised dungeon collection';
      await writeIndex(root, index);
      renameSync(sidecar, nextSidecar);
      renameSync(previousSidecar, sidecar);
      // A reader can see the new JSON before its matching sidecar has been installed.
      expect((await get(app)).headers.get('etag')).toBe(first.headers.get('etag'));
      await new Promise<void>((resolve) => setImmediate(resolve));
      renameSync(nextSidecar, sidecar);
      await vi.waitFor(
        async () => {
          const changed = await get(app);
          expect(changed.headers.get('etag')).not.toBe(first.headers.get('etag'));
          expect(packOf((await changed.json()) as StyleFamilyApi[], 'kenney-mini-dungeon')?.name).toBe(
            'Revised dungeon collection',
          );
        },
        { timeout: 30_000 },
      );
    } finally {
      now.mockRestore();
      head.mockRestore();
    }
  });

  it('refreshes thumbnail availability when blobs arrive or are removed', async () => {
    const { deps } = appWith(undefined);
    const ref = await deps.blobStore.put(PNG, 'image/png');
    await deps.blobStore.delete(ref.hash);
    const root = await library({ 'kenney-mini-dungeon': { hash: ref.hash, visibility: 'library' } });
    const app = createApp(deps);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const now = vi.spyOn(Date, 'now');
    const initial = Date.now();
    const thumbnail = async () =>
      packOf((await (await get(app)).json()) as StyleFamilyApi[], 'kenney-mini-dungeon')?.thumbnailId;
    try {
      expect(await thumbnail()).toBeNull();
      await deps.blobStore.put(PNG, 'image/png');
      now.mockReturnValue(initial + 13 * 60 * 60_000);
      await vi.waitFor(async () => expect(await thumbnail()).toBe(ref.hash), { timeout: 30_000 });
      await deps.blobStore.delete(ref.hash);
      now.mockReturnValue(initial + 26 * 60 * 60_000);
      await vi.waitFor(async () => expect(await thumbnail()).toBeNull(), { timeout: 30_000 });
    } finally {
      now.mockRestore();
    }
  });

  it('tags tabletop packs across styles so a Tabletop game can find them in any look', async () => {
    const { app } = appWith(undefined);
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    const tabletop = families.flatMap((family) =>
      [...family.packs, ...family.sets.flatMap((set) => set.packs)]
        .filter((pack) => pack.tags.includes('use:tabletop'))
        .map(() => family.id),
    );

    expect(packOf(families, 'kaykit-board-game-bits')?.tags).toEqual(['use:tabletop']);
    expect(packOf(families, 'kenney-playing-cards-pack')?.tags).toEqual(['use:tabletop']);
    expect(new Set(tabletop)).toEqual(new Set(['chunky-low-poly', 'flat-cartoon']));
  });

  it('marks only packs whose resolved catalog card is AI-generated', async () => {
    const root = await library({}, ['angais-pixel-art-atlas', 'limezu-modern-interiors'], ['angais-pixel-art-atlas']);
    const { app } = appWith(root);
    const families = (await (await get(app)).json()) as StyleFamilyApi[];

    expect(packOf(families, 'angais-pixel-art-atlas')).toMatchObject({ aiGenerated: true });
    expect(packOf(families, 'limezu-modern-interiors')).toMatchObject({ aiGenerated: false });
  });

  it('returns null when the imported thumb blob is not in the store or was imported as private', async () => {
    const missing = appWith(await library({ 'kenney-mini-dungeon': { hash: `sha256:${'0'.repeat(64)}` } }));
    const absent = (await (await get(missing.app)).json()) as StyleFamilyApi[];
    expect(packOf(absent, 'kenney-mini-dungeon')?.thumbnailId).toBeNull();

    const { deps } = appWith(undefined);
    const ref = await deps.blobStore.put(PNG, 'image/png');
    const root = await library({ 'kenney-mini-dungeon': { hash: ref.hash, visibility: 'private' } });
    const privateApp = createApp(deps);
    privateApp.route(prefix, catalogRoutes({ assetsRoot: root }));
    const families = (await (await get(privateApp)).json()) as StyleFamilyApi[];
    expect(packOf(families, 'kenney-mini-dungeon')?.thumbnailId).toBeNull();
  });

  it('returns null thumbnails and pack ids as names without an asset library', async () => {
    const { app } = appWith(undefined);
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    expect(families.flatMap((f) => f.packs).every((pack) => pack.thumbnailId === null && pack.name === pack.id)).toBe(
      true,
    );
    expect(families.flatMap((family) => family.sets).every((set) => set.requiresPrivateRepository)).toBe(true);
  });

  it('discovers pre-rendered showcase tracks and serves authenticated byte ranges', async () => {
    const { app } = appWith(await libraryWithShowcase());
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    const showcase = families
      .find((family) => family.id === 'isometric-2d')
      ?.sets.find((set) => set.id === 'smallscaleint')?.showcase;

    expect(showcase).toEqual({
      tileVideoUrl: '/api/catalog/style-sets/smallscaleint/showcase/showcase.tiles-row.720.mp4',
      sheetVideoUrl: '/api/catalog/style-sets/smallscaleint/showcase/showcase.sheets.720.mp4',
      stops: [
        {
          id: 'fantasy',
          label: 'Fantasy',
          startSeconds: 0,
          tileFallbackUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.tile.256.gif',
          sheetFallbackUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.sheet.256.gif',
        },
        {
          id: 'modern-zombie',
          label: 'Modern zombie',
          startSeconds: 7.5,
          tileFallbackUrl: '/api/catalog/style-sets/smallscaleint/showcase/2-modern-zombie.tile.256.gif',
          sheetFallbackUrl: '/api/catalog/style-sets/smallscaleint/showcase/2-modern-zombie.sheet.256.gif',
        },
      ],
    });

    const url = showcase!.tileVideoUrl!;
    expect((await app.request(url)).status).toBe(401);
    const full = await app.request(url, { headers: { ...asUser(CREATOR.userId), cookie: 'session=test' } });
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(full.headers.get('content-length')).toBe('6');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('cache-control')).toBe('private, max-age=300');
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(new Uint8Array([0, 1, 2, 3, 4, 5]));

    const partial = await app.request(url, { headers: { ...asUser(CREATOR.userId), range: 'bytes=2-4' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 2-4/6');
    expect(partial.headers.get('content-length')).toBe('3');
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(new Uint8Array([2, 3, 4]));

    const unsatisfiable = await app.request(url, {
      headers: { ...asUser(CREATOR.userId), range: 'bytes=7-9' },
    });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('content-range')).toBe('bytes */6');
  });

  it('prefers a v5 manifest and serves every declared per-stop media file', async () => {
    const { app } = appWith(await libraryWithV5Showcase());
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    const showcase = styleShowcaseSchema.parse(
      families.find((family) => family.id === 'isometric-2d')?.sets.find((set) => set.id === 'smallscaleint')?.showcase,
    );

    expect(showcase.stops).toHaveLength(8);
    expect(showcase.stops.map((stop) => stop.id)).toEqual([
      '1-fantasy',
      '2-desert',
      '3-dinosaurs',
      '4-town',
      '5-modern-zombie',
      '6-zombie-city',
      '7-interior',
      '8-graveyard',
    ]);
    expect(showcase.stops[0]).toEqual({
      id: '1-fantasy',
      label: 'Portal glade ambush',
      startSeconds: 0,
      region: {
        videoUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.region.720.mp4',
        gifUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.region.256.gif',
        posterUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.region.poster.png',
      },
      sheet: {
        videoUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.sheet.720.mp4',
        gifUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.sheet.256.gif',
        posterUrl: '/api/catalog/style-sets/smallscaleint/showcase/1-fantasy.sheet.poster.png',
      },
    });
    expect(showcase.stops[1]?.startSeconds).toBe(3.75);
    expect(showcase.outlineOptions).toEqual({
      id: 'outline-options',
      label: 'Outline options',
      sheet: {
        videoUrl: '/api/catalog/style-sets/smallscaleint/showcase/outline-options.sheet.720.mp4',
        gifUrl: '/api/catalog/style-sets/smallscaleint/showcase/outline-options.sheet.256.gif',
        posterUrl: '/api/catalog/style-sets/smallscaleint/showcase/outline-options.sheet.poster.png',
      },
    });
    expect(showcase).not.toHaveProperty('tileVideoUrl');
    expect(showcase).not.toHaveProperty('sheetVideoUrl');

    const urls = [
      ...showcase.stops.flatMap((stop) => [...Object.values(stop.region ?? {}), ...Object.values(stop.sheet ?? {})]),
      ...Object.values(showcase.outlineOptions?.sheet ?? {}),
    ];
    expect(urls).toHaveLength(51);
    const statuses = await Promise.all(
      urls.map(async (url) => {
        const response = await app.request(url, { headers: { ...asUser(CREATOR.userId), cookie: 'session=test' } });
        await response.arrayBuffer();
        return response.status;
      }),
    );
    expect(statuses).toEqual(Array.from({ length: 51 }, () => 200));
  });

  it('fails closed when a v5 manifest is present but malformed', async () => {
    const { app } = appWith(await libraryWithMalformedV5Showcase());
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    const smallscaleint = families
      .find((family) => family.id === 'isometric-2d')
      ?.sets.find((set) => set.id === 'smallscaleint');

    expect(smallscaleint?.showcase).toBeUndefined();
  });

  it('fails closed when a valid v5 manifest declares a missing media file', async () => {
    const { app } = appWith(await libraryWithMissingV5Media());
    const families = (await (await get(app)).json()) as StyleFamilyApi[];

    expect(
      families.find((family) => family.id === 'isometric-2d')?.sets.find((set) => set.id === 'smallscaleint')?.showcase,
    ).toBeUndefined();
  });

  it('reuses a successful discovered-media allowlist across requests', async () => {
    const root = await libraryWithV5Showcase();
    const { app } = appWith(root);
    const base = '/api/catalog/style-sets/smallscaleint/showcase/';
    const headers = asUser(CREATOR.userId);

    expect((await app.request(`${base}1-fantasy.region.poster.png`, { headers })).status).toBe(200);
    rmSync(join(root, 'sets', 'smallscaleint', 'showcase', 'out', 'media', 'manifest.json'));
    expect((await app.request(`${base}2-desert.region.poster.png`, { headers })).status).toBe(200);
  });

  it('refuses malformed ranges and files outside the discovered showcase allowlist', async () => {
    const { app } = appWith(await libraryWithShowcase());
    const headers = asUser(CREATOR.userId);
    const base = '/api/catalog/style-sets/smallscaleint/showcase/';

    expect((await app.request(`${base}sequence.json`, { headers })).status).toBe(404);
    expect(
      (await app.request(`${base}showcase.tiles-row.720.mp4`, { headers: { ...headers, range: 'wat' } })).status,
    ).toBe(416);
    expect(
      (await app.request('/api/catalog/style-sets/unknown/showcase/showcase.tiles-row.720.mp4', { headers })).status,
    ).toBe(404);
  });

  it('refuses a showcase media directory that escapes its set through a symlink', async () => {
    const { app } = appWith(await libraryWithEscapingShowcase());
    const families = (await (await get(app)).json()) as StyleFamilyApi[];
    const smallscaleint = families
      .find((family) => family.id === 'isometric-2d')
      ?.sets.find((set) => set.id === 'smallscaleint');

    expect(smallscaleint?.showcase).toBeUndefined();
    expect(
      (
        await app.request('/api/catalog/style-sets/smallscaleint/showcase/showcase.tiles-row.720.mp4', {
          headers: { ...asUser(CREATOR.userId), cookie: 'session=test' },
        })
      ).status,
    ).toBe(404);
  });
});
