import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildIndex, cardFiles, INDEX_PATH, loadIndex, readIndexJson, writeIndex } from '@ogm/asset-cards';
import { ID_INDEX_PATH } from '@ogm/asset-cards/id-lookup';
import { schema } from '@ogm/db';

import { createApp } from '../src/app/app.js';
import { editorLibraryRoutes, prefix } from '../src/editor-library/routes.js';
import { asUser, installUsers, makeDeps, type TestUser } from './helpers.js';

vi.mock('@ogm/asset-cards', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ogm/asset-cards')>();
  return {
    ...actual,
    cardFiles: vi.fn(actual.cardFiles),
    loadIndex: vi.fn(actual.loadIndex),
    readIndexJson: vi.fn(actual.readIndexJson),
  };
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const ids = {
  creator: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
  other: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8',
  game: 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9',
};
/* A 1x1 opaque PNG: the smallest picture sharp reads. */
const THUMB = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const lockEntry = (id: string, derived_from?: string[]) => ({
  id,
  path: 'sprites/crate.png',
  source: derived_from ? 'vendored' : 'library',
  ...(derived_from ? { derived_from } : {}),
  sha256: 'a'.repeat(64),
  license: 'fixture',
  rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null },
  added: '2026-11-01',
});

function card(id: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    schema: 'ogm.asset-card/1.0',
    vocab: '2026-10-27',
    id,
    card_type: 'asset',
    status: 'measured',
    title,
    kind: 'sprite',
    subkind: 'tile',
    collection: id.replace(/\/.*@/, '@'),
    provenance: {},
    image: { width_px: 1, height_px: 1, has_alpha: true },
    sprite: { drawn_view: 'iso' },
    source: { files: [{ path: 'piece.png', sha256: `sha256:${'a'.repeat(64)}`, bytes: 1, format: 'png' }] },
    previews: { thumb: 'private/previews/fence.webp' },
    ...extra,
  };
}

function collection(pack: string, title: string, set?: string) {
  const rights = { uses: ['in-game'], audience: 'public', redistribution: 'free' };
  return {
    schema: 'ogm.asset-card/1.0',
    vocab: '2026-10-27',
    id: `t1:${pack}@1`,
    card_type: 'collection',
    status: 'measured',
    title,
    license: 'CC0-1.0',
    rights: {
      ...rights,
      basis: [
        {
          ...rights,
          type: 'license',
          license: 'CC0-1.0',
          ref: 'LICENSE',
          set_by: { role: 'intake-code' },
          confirmed_by: 'fixture',
          date: '2026-11-01',
        },
      ],
    },
    provenance: {},
    ...(set ? { describe: { set } } : {}),
    collection_info: { vendor: 'fixture', version: '1', origin: 'agent-made', counts: { sprite: 1 } },
  };
}

const fenceId = 't1:rural/tiles/fence-a1@1';

async function publish(assets: string) {
  const index = await buildIndex(assets);
  expect(index.errors).toEqual([]);
  await writeIndex(assets, index);
}

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-editor-library-'));
  roots.push(root);
  const checkout = join(root, 'checkout');
  const game = join(checkout, 'games', 'fixture');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.lock.json'), JSON.stringify({ v: 1, set: 'iso-set' }));
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'pixel-art', pov: 'iso', assets: [lockEntry('t1:farm/props/crate@1')] }),
  );
  const assets = join(root, 'assets');
  mkdirSync(join(assets, 'private', 'previews'), { recursive: true });
  writeFileSync(join(assets, 'private', 'previews', 'fence.webp'), THUMB);
  writeFileSync(join(root, 'secret.webp'), new Uint8Array([1]));
  symlinkSync(join(root, 'secret.webp'), join(assets, 'private', 'previews', 'escape.webp'));
  for (const [pack, title, set] of [
    ['rural', '2D HD Rural Tileset v1', 'iso-set'],
    ['farm', 'Farm Décor'],
    ['other', 'Other', 'other-set'],
  ] as const) {
    const dir = join(assets, 'packs', pack);
    mkdirSync(join(dir, 'cards'), { recursive: true });
    writeFileSync(join(dir, 'collection.card.json'), JSON.stringify(collection(pack, title, set)));
  }
  for (const asset of [
    card(fenceId, 'Fence A1'),
    card('t1:rural/tiles/escape@1', 'Wall Z1', { previews: { thumb: 'private/previews/escape.webp' } }),
    card('t1:rural/tiles/tree-z1@1', 'Tree Z1', { generation: { method: 'ai', tool: 'fixture' } }),
    card('t1:farm/props/crate@1', 'Crate'),
    card('t1:other/tiles/tree@1', 'Tree A1'),
  ]) {
    const [, pack, name] = /^t1:([^/]+)\/[^/]+\/([^@]+)@1$/.exec(asset.id)!;
    writeFileSync(join(assets, 'packs', pack!, 'cards', `${name}.card.json`), JSON.stringify(asset));
  }
  await publish(assets);
  return { checkout, assets };
}

/** `shared`: the game lives in a shared repository whose one daemon has another slug (Dusk Helm in open-games). */
function appWith(checkout: string, assets: string | undefined, shared = false) {
  const user = (userId: string): TestUser => ({
    kind: 'user',
    userId,
    email: `${userId}@example.test`,
    displayName: 'Creator',
    platformRole: 'none',
    capability: 'creator',
  });
  const deps = makeDeps();
  installUsers(deps, [user(ids.creator), user(ids.other)]);
  const now = '2026-11-01T00:00:00.000Z';
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.creator,
      slug: shared ? 'dusk-helm' : 'fixture',
      githubOwner: 'example',
      githubRepo: 'repo',
      githubPath: 'games/fixture',
      title: 'Fixture',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'fixture',
      repo: 'example/repo',
      checkoutPath: checkout,
      unit: 'fixture.service',
      envFile: '/fixture.env',
      port: 34567,
      status: 'idle',
      createdAt: now,
    })
    .run();
  const app = createApp(deps);
  app.route(prefix, editorLibraryRoutes(assets));
  return Object.assign(app, { deps });
}

const libraryUrl = `/api/v1/games/${ids.game}/editor/library`;
const thumbUrl = (card: string) => `${libraryUrl}/thumb?card=${encodeURIComponent(card)}`;

describe('map maker asset library', () => {
  it("lists the game's style set for its editors only, without library paths", async () => {
    const { checkout, assets } = await fixture();
    const app = appWith(checkout, assets);

    expect((await app.request(libraryUrl)).status).toBe(401);
    expect((await app.request(libraryUrl, { headers: asUser(ids.other) })).status).toBe(404);
    const response = await app.request(libraryUrl, { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, max-age=300');
    const body = await response.json();
    expect(body).toMatchObject({
      set: 'iso-set',
      groups: [
        { id: 'fences', label: 'Fences' },
        { id: 'walls', label: 'Walls' },
        { id: 'nature', label: 'Nature' },
        { id: 'props', label: 'Props' },
      ],
      packs: [
        { id: 'farm', label: 'Farm Décor' },
        { id: 'rural', label: 'Rural' },
      ],
    });
    /* The whole set, plus the packs the game's assets.lock already uses; never another set's pieces. */
    expect(body.items.map((item: { id: string }) => item.id)).toEqual([
      't1:rural/tiles/fence-a1@1',
      't1:rural/tiles/escape@1',
      't1:rural/tiles/tree-z1@1',
      't1:farm/props/crate@1',
    ]);
    expect(JSON.stringify(body)).not.toContain('previews');
  });

  it('serves the published library during a rewrite without loading JSON or walking cards', async () => {
    const { checkout, assets } = await fixture();
    const app = appWith(checkout, assets);
    const headers = asUser(ids.creator);
    const readFence = async () => {
      const response = await app.request(libraryUrl, { headers });
      expect(response.status).toBe(200);
      const { items } = (await response.json()) as { items: { id: string; label: string }[] };
      return items.find((item) => item.id === fenceId)?.label;
    };
    vi.mocked(cardFiles).mockClear();
    vi.mocked(loadIndex).mockClear();
    vi.mocked(readIndexJson).mockClear();

    // The next JSON generation can be in flight while the last sidecar is still serving requests.
    const jsonIndex = join(assets, INDEX_PATH);
    const packs = join(assets, 'packs');
    const savedPacks = join(assets, 'unavailable-packs');
    renameSync(jsonIndex, join(assets, 'index', '.cards.index.in-progress'));
    renameSync(packs, savedPacks);
    expect.soft(await readFence()).toBe('Fence A1');
    expect(existsSync(jsonIndex)).toBe(false);
    renameSync(savedPacks, packs);
    writeFileSync(join(assets, 'packs/rural/cards/fence-a1.card.json'), JSON.stringify(card(fenceId, 'Fence B2')));
    expect.soft(await readFence()).toBe('Fence A1');
    await publish(assets);
    expect.soft(await readFence()).toBe('Fence B2');
    expect.soft(cardFiles).not.toHaveBeenCalled();
    expect.soft(loadIndex).not.toHaveBeenCalled();
    expect.soft(readIndexJson).not.toHaveBeenCalled();
  });

  it('builds a fresh style-set and pack library without hydrating full card payloads', async () => {
    const { checkout, assets } = await fixture();
    const db = new DatabaseSync(join(assets, ID_INDEX_PATH));
    try {
      db.exec('DELETE FROM payloads');
    } finally {
      db.close();
    }
    const app = appWith(checkout, assets);
    const headers = asUser(ids.creator);

    const response = await app.request(libraryUrl, { headers });
    expect(response.status).toBe(200);
    const library = await response.json();
    expect(library.set).toBe('iso-set');
    expect(library.items.map((item: { id: string }) => item.id)).toEqual([
      fenceId,
      't1:rural/tiles/escape@1',
      't1:rural/tiles/tree-z1@1',
      't1:farm/props/crate@1',
    ]);
    expect(library.packs).toEqual([
      { id: 'farm', label: 'Farm Décor' },
      { id: 'rural', label: 'Rural' },
    ]);
    expect((await app.request(thumbUrl(fenceId), { headers })).status).toBe(200);
  });

  it('serves a thumbnail only by a card id in the library, and never a file outside the asset root', async () => {
    const { checkout, assets } = await fixture();
    const app = appWith(checkout, assets);
    const headers = asUser(ids.creator);

    expect((await app.request(thumbUrl('t1:rural/tiles/fence-a1@1'), { headers: asUser(ids.other) })).status).toBe(404);
    const thumb = await app.request(thumbUrl('t1:rural/tiles/fence-a1@1'), { headers });
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('content-type')).toBe('image/webp');
    expect(thumb.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(thumb.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).format).toBe('webp');

    /* Not in this game's library (another set), a symlink out of the asset root, and a raw path all 404. */
    expect((await app.request(thumbUrl('t1:other/tiles/tree@1'), { headers })).status).toBe(404);
    expect((await app.request(thumbUrl('t1:rural/tiles/escape@1'), { headers })).status).toBe(404);
    expect((await app.request(thumbUrl('private/previews/fence.webp'), { headers })).status).toBe(404);
  });

  it('cuts a piece out of its transparent canvas, so a wall drawn in one corner fills its tile', async () => {
    const { checkout, assets } = await fixture();
    /* A 128x256 iso tile whose only drawing is a 20x30 piece near the bottom left. */
    const piece = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#806040' } })
      .png()
      .toBuffer();
    const tile = await sharp({
      create: { width: 128, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([{ input: piece, left: 4, top: 200 }])
      .png()
      .toBuffer();
    writeFileSync(join(assets, 'private', 'previews', 'fence.webp'), tile);
    const app = appWith(checkout, assets);

    const thumb = await app.request(thumbUrl('t1:rural/tiles/fence-a1@1'), { headers: asUser(ids.creator) });
    expect(thumb.status).toBe(200);
    const meta = await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 20, 30]);
  });

  it('finds the checkout of a game that shares its repository with other games', async () => {
    const { checkout, assets } = await fixture();
    const app = appWith(checkout, assets, true);

    expect((await app.request(libraryUrl, { headers: asUser(ids.creator) })).status).toBe(200);
  });

  it('keeps AI-made pieces in the editor library', async () => {
    const { checkout, assets } = await fixture();
    const app = appWith(checkout, assets);
    const headers = asUser(ids.creator);
    const listed = async () =>
      ((await (await app.request(libraryUrl, { headers })).json()) as { items: { id: string }[] }).items.map(
        (item) => item.id,
      );
    expect(await listed()).toContain('t1:rural/tiles/tree-z1@1');

    expect(await listed()).toContain('t1:rural/tiles/tree-z1@1');
  });

  it('reports the library unavailable when the host has no asset library', async () => {
    const { checkout } = await fixture();
    const app = appWith(checkout, undefined);

    expect((await app.request(libraryUrl, { headers: asUser(ids.creator) })).status).toBe(404);
  });
});

describe('what the game’s own files were made from', () => {
  const url = `/api/v1/games/${ids.game}/editor/originals`;
  const orc = 't1:kenney-mini-dungeon/character-orc@2.0';
  const axe = 't1:kenney-mini-dungeon/weapon-axe@2.0';

  it('is told to the game’s editors, nearest first, also through a file made from another', async () => {
    const { checkout, assets } = await fixture();
    const locked = [
      lockEntry(orc),
      lockEntry('t3:fixture/model/orc', [orc]),
      lockEntry('t3:fixture/model/orc-armed', ['t3:fixture/model/orc', axe]),
      lockEntry('t3:fixture/model/own', []),
      lockEntry('t3:fixture/model/round-a', ['t3:fixture/model/round-b']),
      lockEntry('t3:fixture/model/round-b', ['t3:fixture/model/round-a']),
    ];
    const lock = { version: 1, family: 'any', pov: 'iso', assets: locked };
    writeFileSync(join(checkout, 'games', 'fixture', 'assets.lock.json'), JSON.stringify(lock));
    const app = appWith(checkout, assets);

    expect((await app.request(url)).status).toBe(401);
    expect((await app.request(url, { headers: asUser(ids.other) })).status).toBe(404);
    const response = await app.request(url, { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      originals: {
        't3:fixture/model/orc': [orc],
        't3:fixture/model/orc-armed': ['t3:fixture/model/orc', axe, orc],
        't3:fixture/model/round-a': ['t3:fixture/model/round-b', 't3:fixture/model/round-a'],
        't3:fixture/model/round-b': ['t3:fixture/model/round-a', 't3:fixture/model/round-b'],
      },
    });
  });

  it('is nothing for a game with no readable lock', async () => {
    const { checkout, assets } = await fixture();
    rmSync(join(checkout, 'games', 'fixture', 'assets.lock.json'));
    const response = await appWith(checkout, assets).request(url, { headers: asUser(ids.creator) });
    expect(await response.json()).toEqual({ originals: {} });
  });
});
