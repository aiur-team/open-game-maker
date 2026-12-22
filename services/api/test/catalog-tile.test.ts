import { cpSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

import { buildIndex, loadCatalog, openPublishedCatalog, writeCatalogSnapshot } from '@ogm/asset-cards';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { prewarmThumbnails } from '../src/catalog/prewarm-thumbnails.js';
import { optimizedThumbnail } from '../src/catalog/thumbnail-cache.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

async function fixture(capable = true, privateVisibility = false, privateOtherPreview = false) {
  const root = mkdtempSync(join(tmpdir(), 'catalog-tile-'));
  cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
    recursive: true,
  });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', title: 'Dungeon' }] }),
  );
  const index = await buildIndex(root);
  const card = index.cards.find((item) => item.id === 't1:kenney-mini-dungeon/character-orc@2.0')!;
  if (privateVisibility) Object.assign(card, { visibility: 'private' });
  if (privateOtherPreview) Object.assign(card.previews!, { sheet: 'private/previews/other.png' });
  const image = join(root, card.previews!.thumb!);
  mkdirSync(dirname(image), { recursive: true });
  const makeImage = (background: string) =>
    sharp({ create: { width: 1200, height: 800, channels: 4, background } })
      .png()
      .toBuffer();
  writeFileSync(image, await makeImage('#ab1823'));
  const catalogue = await loadCatalog(root, index);
  let source = catalogue;
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'tile',
      email: 'tile@example.test',
      displayName: 'Tile',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  let supports = capable;
  let capabilityCheck = async () => supports;
  app.route(
    prefix,
    catalogRoutes({ assetsRoot: root, assets: async () => source, supportsPrivateTiles: () => capabilityCheck() }),
  );
  return {
    root,
    card,
    image,
    makeImage,
    catalogue,
    app,
    async usePublication() {
      await writeCatalogSnapshot(root, catalogue, index, Date.now());
      const published = openPublishedCatalog(root);
      expect(published?.assets).toEqual([]);
      source = published!;
    },
    headers: asUser('tile'),
    setCapability: (value: boolean) => (supports = value),
    setCapabilityCheck: (check: () => Promise<boolean>) => (capabilityCheck = check),
  };
}

it('pages the in-game grid with the same ordering and a smaller private list payload', async () => {
  const f = await fixture();
  try {
    const full = await f.app.request('/api/catalog/assets?limit=1', { headers: f.headers });
    const fullText = await full.text();
    const fullPage = JSON.parse(fullText) as { assets: { id: string }[]; nextCursor: string };
    expect(fullPage.nextCursor).toBeTruthy();
    const first = await f.app.request('/api/catalog/assets?limit=1&view=tile', { headers: f.headers });
    const tileText = await first.text();
    const page = JSON.parse(tileText) as {
      assets: { id: string; previews: Record<string, string>; clips?: unknown }[];
      nextCursor: string;
    };
    expect(page.assets.map((asset) => asset.id)).toEqual(fullPage.assets.map((asset) => asset.id));
    expect(page.assets[0]).not.toHaveProperty('clips');
    expect(Buffer.byteLength(tileText)).toBeLessThan(Buffer.byteLength(fullText));
    expect(first.headers.get('cache-control')).toBe('private, no-cache');
    const conditional = await f.app.request('/api/catalog/assets?limit=1&view=tile', {
      headers: { ...f.headers, 'if-none-match': first.headers.get('etag')! },
    });
    expect(conditional.status).toBe(304);
    const second = await f.app.request(
      `/api/catalog/assets?limit=1&view=tile&cursor=${encodeURIComponent(page.nextCursor)}`,
      { headers: f.headers },
    );
    const next = (await second.json()) as { assets: { id: string }[] };
    expect(next.assets[0]!.id).not.toBe(page.assets[0]!.id);
    expect((await f.app.request('/api/catalog/assets?limit=1&view=tile')).status).toBe(401);
    expect((await f.app.request('/api/catalog/assets?view=invalid', { headers: f.headers })).status).toBe(400);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('serves a rights-checked, content-addressed WebP and invalidates it when the original changes', async () => {
  const f = await fixture();
  try {
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
    expect((await f.app.request(url)).status).toBe(401);
    const image = await f.app.request(url, { headers: f.headers });
    expect(image.status).toBe(200);
    const location = image.headers.get('content-location')!;
    expect(location).toMatch(/\/tile-[a-f0-9]{64}$/);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect(image.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate, immutable');
    expect(image.headers.get('vary')).toContain('Cookie');
    expect(image.headers.get('vary')).toContain('Authorization');
    const bytes = Buffer.from(await image.arrayBuffer());
    expect(location.endsWith(createHash('sha256').update(bytes).digest('hex'))).toBe(true);
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 256, height: 171, format: 'webp' });
    const cached = await f.app.request(location, {
      headers: { ...f.headers, 'if-none-match': image.headers.get('etag')! },
    });
    expect(cached.status).toBe(304);
    expect((await f.app.request(location, { headers: { 'if-none-match': image.headers.get('etag')! } })).status).toBe(
      401,
    );
    writeFileSync(f.image, await f.makeImage('#205f8a'));
    const changed = await f.app.request(url, { headers: f.headers });
    expect(changed.headers.get('content-location')).not.toBe(location);
    expect((await f.app.request(location, { headers: f.headers })).status).toBe(404);
    const recovered = f.catalogue.recovered.get(f.card.id)!;
    const alias = 'packs/kenney-mini-dungeon/2.0/extracted/preview.webp';
    mkdirSync(dirname(join(f.root, alias)), { recursive: true });
    linkSync(f.image, join(f.root, alias));
    recovered.rights.uses = ['style-reference'];
    recovered.sourcePath = alias;
    expect((await f.app.request(url, { headers: f.headers })).status).toBe(404);
    recovered.rights.uses = [];
    expect((await f.app.request(url, { headers: f.headers })).status).toBe(404);
    expect(
      (await f.app.request(location, { headers: { ...f.headers, 'if-none-match': image.headers.get('etag')! } }))
        .status,
    ).toBe(404);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('keeps thumbnails available without writing through a symlinked cache directory', async () => {
  const f = await fixture();
  try {
    const outside = join(f.root, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(f.root, 'private'), 'dir');
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
    const image = await f.app.request(url, { headers: f.headers });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect(readdirSync(outside)).toEqual([]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('serves the intact model render when the preferred thumbnail is missing', async () => {
  const f = await fixture(true, false, true);
  try {
    const sheet = join(f.root, f.card.previews!.sheet!);
    mkdirSync(dirname(sheet), { recursive: true });
    cpSync(f.image, sheet);
    rmSync(f.image);

    const page = await f.app.request('/api/catalog/browser', {
      method: 'POST',
      headers: { ...f.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ path: [], kinds: ['model'], results: true }),
    });
    expect(page.status).toBe(200);
    const { assets } = (await page.json()) as { assets: { id: string; previews: { thumb: string } }[] };
    const url = assets.find(({ id }) => id === f.card.id)!.previews.thumb;
    expect((await f.app.request(url)).status).toBe(401);
    const image = await f.app.request(url, { headers: f.headers });
    expect(image.status).toBe(200);
    expect(await sharp(Buffer.from(await image.arrayBuffer())).metadata()).toMatchObject({
      format: 'webp',
      width: 256,
    });

    f.setCapability(false);
    const fallback = await f.app.request(url, { headers: f.headers });
    expect(fallback.status).toBe(302);
    expect(fallback.headers.get('location')).toBe(url.replace(/\/tile$/, '/sheet'));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('prewarms available previews and reuses them on subsequent runs', async () => {
  const f = await fixture();
  try {
    const first = await prewarmThumbnails(f.root, f.catalogue);
    expect(first.processed).toBeGreaterThan(0);
    expect(first.distinct).toBeGreaterThan(0);
    expect(first.bytes).toBeGreaterThan(0);
    expect(first.failed).toBe(0);
    const files = readdirSync(join(f.root, 'private', 'catalogue-thumbnails', 'tiles-v4')).sort();
    expect(await prewarmThumbnails(f.root, f.catalogue)).toEqual(first);
    expect(readdirSync(join(f.root, 'private', 'catalogue-thumbnails', 'tiles-v4')).sort()).toEqual(files);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it.each([
  { audience: 'public' as const, redistribution: 'none' as const },
  { audience: 'public' as const, redistribution: 'in-build' as const },
  { audience: 'private' as const, redistribution: 'in-build' as const },
  { audience: 'private' as const, redistribution: 'free' as const },
  { audience: 'public' as const, redistribution: 'free' as const },
])(
  'marks previews with $audience audience and $redistribution redistribution',
  async (rights) => {
    const f = await fixture();
    try {
      Object.assign(f.catalogue.recovered.get(f.card.id)!.rights, rights);
      const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
      const response = await f.app.request(url, { headers: f.headers });
      expect(response.status).toBe(200);
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
      const location = response.headers.get('content-location')!;
      expect((await f.app.request(location, { headers: f.headers })).status).toBe(200);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  },
  30_000,
);

it('marks a preview stored in a private directory even when its rights are public and free', async () => {
  const f = await fixture();
  try {
    const media = f.catalogue.recovered.get(f.card.id)!;
    Object.assign(media.rights, { audience: 'public', redistribution: 'free' });
    const privatePath = 'private/previews/sample.png';
    mkdirSync(dirname(join(f.root, privatePath)), { recursive: true });
    cpSync(f.image, join(f.root, privatePath));
    media.previews.thumb = privatePath;
    const response = await f.app.request(`/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`, {
      headers: f.headers,
    });
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it.each([
  { visibility: true, otherPreview: false },
  { visibility: false, otherPreview: true },
])(
  'marks a card with private visibility or a separate private preview',
  async ({ visibility, otherPreview }) => {
    const f = await fixture(true, visibility, otherPreview);
    try {
      Object.assign(f.catalogue.recovered.get(f.card.id)!.rights, { audience: 'public', redistribution: 'free' });
      const response = await f.app.request(`/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`, {
        headers: f.headers,
      });
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  },
  30_000,
);

it('falls back to the original preview when the active commit service lacks marker protection', async () => {
  const f = await fixture(false);
  try {
    f.catalogue.recovered.get(f.card.id)!.rights.redistribution = 'none';
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
    const response = await f.app.request(url, { headers: f.headers });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(url.replace('/tile', '/thumb'));
    expect((await f.app.request(response.headers.get('location')!, { headers: f.headers })).status).toBe(200);
    expect((await f.app.request(`${url}-${'0'.repeat(64)}`, { headers: f.headers })).status).toBe(404);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('rechecks capability before serving an already-cached restricted tile', async () => {
  const f = await fixture();
  try {
    f.catalogue.recovered.get(f.card.id)!.rights.redistribution = 'none';
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
    const first = await f.app.request(url, { headers: f.headers });
    const location = first.headers.get('content-location')!;
    expect(first.status).toBe(200);
    f.setCapability(false);
    expect(
      (await f.app.request(location, { headers: { ...f.headers, 'if-none-match': first.headers.get('etag')! } }))
        .status,
    ).toBe(404);
    expect((await f.app.request(url, { headers: f.headers })).status).toBe(302);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('falls back if marker protection disappears while the thumbnail is being generated', async () => {
  const f = await fixture();
  try {
    f.catalogue.recovered.get(f.card.id)!.rights.redistribution = 'none';
    let checks = 0;
    f.setCapabilityCheck(async () => ++checks === 1);
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
    const response = await f.app.request(url, { headers: f.headers });
    expect(response.status).toBe(302);
    expect(checks).toBe(2);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('stops a canceled tile request while the commit capability check is in flight', async () => {
  const f = await fixture();
  let start!: () => void;
  let finish!: (supported: boolean) => void;
  const started = new Promise<void>((resolve) => (start = resolve));
  const pending = new Promise<boolean>((resolve) => (finish = resolve));
  const controller = new AbortController();
  try {
    f.setCapabilityCheck(() => {
      start();
      return pending;
    });
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile`;
    const request = f.app.request(url, { headers: f.headers, signal: controller.signal });
    await started;
    controller.abort();
    let completed = false;
    void request.then(
      () => {
        completed = true;
      },
      () => {
        completed = true;
      },
    );
    await vi.waitFor(() => expect(completed).toBe(true), { timeout: 1_000 });
    expect((await request).status).toBe(499);
  } finally {
    finish(false);
    controller.abort();
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('preserves a pixel-art palette when producing a tile', async () => {
  const f = await fixture();
  try {
    f.catalogue.recovered.get(f.card.id)!.rights.redistribution = 'none';
    const pixels = Buffer.alloc(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i++) {
      pixels[i * 4] = i % 2 ? 255 : 0;
      pixels[i * 4 + 1] = i % 2 ? 0 : 255;
      pixels[i * 4 + 3] = 255;
    }
    writeFileSync(
      f.image,
      await sharp(pixels, { raw: { width: 16, height: 16, channels: 4 } })
        .png()
        .toBuffer(),
    );
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile?pixel=1`;
    const image = await f.app.request(url, { headers: f.headers });
    expect(image.status).toBe(200);
    const decoded = await sharp(Buffer.from(await image.arrayBuffer()))
      .ensureAlpha()
      .raw()
      .toBuffer();
    expect(decoded).toEqual(pixels);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('keeps animated preview frames and timing in the WebP tile', async () => {
  const f = await fixture();
  try {
    f.catalogue.recovered.get(f.card.id)!.rights.redistribution = 'in-build';
    const pixels = Buffer.alloc(16 * 32 * 4);
    for (let i = 0; i < 16 * 32; i++) {
      pixels[i * 4 + (i < 16 * 16 ? 0 : 1)] = 255;
      pixels[i * 4 + 3] = 255;
    }
    const gif = await sharp(pixels, { raw: { width: 16, height: 32, channels: 4, pageHeight: 16 } })
      .gif({ delay: [100, 200], loop: 0 })
      .toBuffer();
    expect((await sharp(gif, { animated: true }).metadata()).pages).toBe(2);
    writeFileSync(f.image, gif);
    const url = `/api/catalog/assets/${encodeURIComponent(f.card.id)}/media/tile?pixel=1`;
    const image = await f.app.request(url, { headers: f.headers });
    expect(image.status).toBe(200);
    const bytes = Buffer.from(await image.arrayBuffer());
    expect(bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
    expect(await sharp(bytes, { animated: true }).metadata()).toMatchObject({
      format: 'webp',
      pages: 2,
      delay: [100, 200],
      loop: 0,
    });
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('does not decode a virtual atlas source again after its thumbnail is cached', async () => {
  const f = await fixture();
  try {
    let reads = 0;
    const source = {
      identity: 'atlas-row-and-file-generation',
      async load() {
        reads++;
        return f.makeImage('#ab1823');
      },
    };
    const first = await optimizedThumbnail(f.root, source, { pixel: true });
    expect(await optimizedThumbnail(f.root, source, { pixel: true })).toEqual(first);
    expect(reads).toBe(1);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('marks the shared output when requests for the same source overlap', async () => {
  const f = await fixture();
  try {
    const [first, second] = await Promise.all([
      optimizedThumbnail(f.root, f.image),
      optimizedThumbnail(f.root, f.image),
    ]);
    expect(first.bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
    expect(second.digest).toBe(first.digest);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('lets cold misses share a stalled capability check before they occupy encoding slots', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-tile-capability-'));
  let finish!: (supported: boolean) => void;
  const response = new Promise<boolean>((resolve) => (finish = resolve));
  const check = vi.fn(() => response);
  const requests = Array.from({ length: 4 }, (_, index) =>
    optimizedThumbnail(root, Buffer.from(`source-${index}`), { beforeGenerate: check }),
  );
  try {
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(4), { timeout: 1_000 });
  } finally {
    finish(false);
    await Promise.allSettled(requests);
    rmSync(root, { recursive: true, force: true });
  }
});

it('regenerates a cache entry if its bytes lack the private marker', async () => {
  const f = await fixture();
  try {
    const original = await optimizedThumbnail(f.root, f.image);
    const unmarked = await sharp(f.image).resize(256, 256, { fit: 'inside' }).webp().toBuffer();
    const digest = createHash('sha256').update(unmarked).digest('hex');
    const dir = join(f.root, 'private', 'catalogue-thumbnails', 'tiles-v4');
    const ref = readdirSync(dir).find((name) => name.endsWith('.ref'))!;
    writeFileSync(join(dir, `${digest}.webp`), unmarked);
    writeFileSync(join(dir, ref), digest);
    const next = await optimizedThumbnail(f.root, f.image);
    expect(next.digest).toBe(original.digest);
    expect(next.bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('requests pixel-safe tiles for UI art as well as sprites', async () => {
  const f = await fixture();
  try {
    const asset = f.catalogue.assets.find((item) => item.id === f.card.id)!;
    asset.kind = 'ui-kit';
    const response = await f.app.request('/api/catalog/assets?view=tile&q=orc', { headers: f.headers });
    const page = (await response.json()) as { assets: { id: string; previews: { thumb?: string } }[] };
    expect(page.assets.find((item) => item.id === asset.id)?.previews.thumb).toContain('?pixel=1');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it.each([false, true])('authenticates and scopes browser samples (SQLite: %s)', async (published) => {
  const f = await fixture();
  try {
    if (published) await f.usePublication();
    const post = (body: unknown, headers: Record<string, string> = f.headers) =>
      f.app.request('/api/catalog/browser', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await post({ path: [] }, {})).status).toBe(401);
    const allowed = { ids: [f.card.id], packs: [], excluded: [] };
    const top = await post({ path: [], allowed });
    expect(top.status).toBe(200);
    const first = await top.json();
    expect(first.generation).toBe(f.catalogue.generation);
    expect(first.categories).toEqual([
      expect.objectContaining({
        id: 'visual',
        count: 1,
        samples: [expect.objectContaining({ id: f.card.id })],
      }),
    ]);
    const sample = first.categories[0].samples[0];
    expect(sample.previews.thumb).toMatch(/^\/api\/catalog\/assets\/.+\/media\/tile$/);
    expect(sample).not.toHaveProperty('sourceResources');
    expect((await f.app.request(sample.previews.thumb)).status).toBe(401);
    const leaf = await post({ path: ['visual'], allowed, results: true });
    expect((await leaf.json()).assets.map((asset: { id: string }) => asset.id)).toEqual([f.card.id]);
    const uncounted = await (await post({ path: ['visual'], allowed, results: true, includeFacets: false })).json();
    expect(uncounted.assets.map((asset: { id: string }) => asset.id)).toEqual([f.card.id]);
    expect(uncounted.packs).toEqual({});
    const excluded = await post({ path: [], allowed: { ...allowed, excluded: [f.card.id] } });
    expect((await excluded.json()).categories).toEqual([]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

it('keeps editor rig filtering and preview metadata when browsing the shared picker', async () => {
  const f = await fixture();
  try {
    const asset = f.catalogue.assets.find(({ id }) => id === f.card.id)!;
    const makeCandidate = (id: string, targetRigId: string) => ({
      ...asset,
      id,
      kind: 'animation' as const,
      style: 'any',
      targetRigId,
      previews: { source: '/api/catalog/media/swing' },
      clips: [{ name: 'Swing', duration_s: 1 }],
    });
    f.catalogue.assets = [makeCandidate('other', 'rig:other'), makeCandidate('matching', 'rig:hero')];
    const response = await f.app.request('/api/catalog/browser', {
      method: 'POST',
      headers: { ...f.headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        path: [],
        editorKind: 'animation',
        editorRig: 'rig:hero',
        editorStyle: 'chunky-low-poly',
        results: true,
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      editorFilterApplied: true,
      assets: [
        {
          id: 'matching',
          targetRigId: 'rig:hero',
          previews: { source: '/api/catalog/media/swing' },
          clips: [{ name: 'Swing' }],
        },
      ],
    });
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
