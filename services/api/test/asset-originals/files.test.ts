import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import type { Principal } from '@ogm/contracts';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { createApp } from '../../src/app/app.js';
import { setOriginalsSetting, type OriginalsSetting } from '../../src/asset-originals/policy.js';
import { catalogRoutes, prefix } from '../../src/catalog/routes.js';
import { makeDeps } from '../helpers.js';
import { publishCatalog } from '../publish-catalog.js';

const LIBRARY = fileURLToPath(new URL('../../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const PACK = 'packs/kenney-mini-dungeon';
const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
type User = Extract<Principal, { kind: 'user' }>;
type Card = {
  status: string;
  rights?: unknown;
  source: { files: { path: string; sha256?: string }[] };
};
type Lock = {
  entry: { id: string; path: string; sha256: string; source: string };
  files: { path: string; sha256: string; bytes: number; url?: string }[];
  original: boolean;
};

/** The fixture library with the orc's files on disk, its card and collection as the case needs them. */
async function library(
  change: { redistribution?: string; card?: string; collection?: string; setting?: OriginalsSetting } = {},
) {
  const root = testTempDir('ogm-originals-');
  cpSync(LIBRARY, root, { recursive: true });
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const edit = (path: string, apply: (card: Card) => void) => {
    const card = JSON.parse(readFileSync(join(root, path), 'utf8')) as Card;
    apply(card);
    writeFileSync(join(root, path), JSON.stringify(card));
    return card;
  };
  edit(`${PACK}/collection.card.json`, (card) => {
    if (change.collection) card.status = change.collection;
    if (change.redistribution) {
      const rights = card.rights as { redistribution: string; basis: { redistribution: string }[] };
      rights.redistribution = change.redistribution;
      for (const basis of rights.basis) basis.redistribution = change.redistribution;
    }
  });
  const orc = edit(`${PACK}/cards/character-orc.card.json`, (card) => {
    if (change.card) card.status = change.card;
  });
  for (const { path } of orc.source.files) {
    const file = join(root, PACK, '2.0/extracted', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `bytes of ${path}`);
  }
  const index = await buildIndex(root);
  await writeIndex(root, index);
  await publishCatalog(root, index);
  const deps = makeDeps();
  let principal: Principal = { kind: 'anonymous' };
  deps.registry.principalResolvers.push(async () => principal);
  if (change.setting) setOriginalsSetting(deps.db, change.setting);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const as = (over: Partial<User> | null) => {
    principal = over
      ? { kind: 'user', userId: 'u', displayName: 'U', platformRole: 'none', capability: 'creator', ...over }
      : { kind: 'anonymous' };
  };
  const get = (path: string) => app.request(`/api/catalog/assets/${encodeURIComponent(ORC)}/${path}`);
  return { app, as, get, root };
}

const agent = { id: 'agt_01JF0000000000000000000000' };
const people: [string, Partial<User>][] = [
  ['a maker', {}],
  ['a maker’s agent', { agent }],
];
const hashOf = (bytes: string) => createHash('sha256').update(bytes).digest('hex');

describe('the files of a catalogue asset', { timeout: 60_000 }, () => {
  it('go to no visitor and no player, whatever the setting', async () => {
    const { as, get } = await library({ setting: 'members' });
    as({});
    const { files } = (await (await get('lock')).json()) as Lock;
    const paths = ['lock', `files/${files[0]!.sha256}`];
    as(null);
    for (const path of paths) expect((await get(path)).status).toBe(401);
    for (const player of [{ capability: 'player' }, { capability: 'player', agent }] as const) {
      as(player);
      for (const path of paths) expect((await get(path)).status).toBe(403);
    }
  });

  it.each([
    ['licence', 'none', false],
    ['licence', 'in-build', false],
    ['licence', 'free', true],
    ['members', 'none', true],
    ['members', 'in-build', true],
    ['members', 'free', true],
  ] as const)('with %s and redistribution %s: %s', async (setting, redistribution, original) => {
    const { as, get } = await library({ setting, redistribution });
    for (const [, who] of people) {
      as(who);
      const response = await get('lock');
      expect(response.status).toBe(200);
      const lock = (await response.json()) as Lock;
      // Anybody who makes games may use the asset by its id; only the bytes follow the setting.
      expect(lock.entry).toMatchObject({ id: ORC, source: 'library', rights: { redistribution } });
      expect(lock.original).toBe(original);
      expect(lock.files[0]).toMatchObject({ path: lock.entry.path, sha256: lock.entry.sha256 });
      for (const { path, sha256, bytes, url } of lock.files) {
        const file = await get(`files/${sha256}`);
        expect(url !== undefined).toBe(original);
        expect(file.status).toBe(original ? 200 : 403);
        const body = await file.text();
        if (!original) {
          expect(JSON.parse(body)).toEqual({ error: 'asset_original_restricted' });
          continue;
        }
        expect(url).toBe(`/api/catalog/assets/${encodeURIComponent(ORC)}/files/${sha256}`);
        expect(body).toBe(`bytes of ${path}`);
        expect([hashOf(body), body.length]).toEqual([sha256, bytes]);
        expect(file.headers.get('content-type')).toBe('application/octet-stream');
        expect(file.headers.get('content-disposition')).toBe('attachment');
        expect(file.headers.get('x-content-type-options')).toBe('nosniff');
        expect(file.headers.get('cache-control')).toBe('private, no-store');
      }
    }
  });

  it.each([
    ['card', 'quarantined'],
    ['card', 'rejected'],
    ['collection', 'quarantined'],
    ['collection', 'rejected'],
  ] as const)('stay closed when the %s is %s, with members too', async (part, status) => {
    const { as, get } = await library({ setting: 'members', [part]: status });
    for (const who of [...people.map(([, over]) => over), { platformRole: 'admin' }] as Partial<User>[]) {
      as(who);
      for (const path of ['lock', `files/${hashOf('bytes of anything')}`, 'media/source']) {
        const response = await get(path);
        expect([path, response.status]).toEqual([path, path === 'media/source' ? 404 : 403]);
        if (path !== 'media/source') expect(await response.json()).toEqual({ error: 'asset_closed' });
      }
    }
  });

  it('are only the asset’s own', async () => {
    const { app, as, get, root } = await library({ setting: 'members' });
    writeFileSync(join(root, PACK, '2.0/extracted/other.txt'), 'other');
    as({ agent });
    expect((await get(`files/${hashOf('other')}`)).status).toBe(404);
    expect((await get('files/..%2Fother.txt')).status).toBe(404);
    const unknown = encodeURIComponent('t1:kenney-mini-dungeon/none@2.0');
    for (const path of ['lock', `files/${hashOf('other')}`])
      expect((await app.request(`/api/catalog/assets/${unknown}/${path}`)).status).toBe(404);
  });
});

describe('a catalogue asset for a machine without the library', { timeout: 60_000 }, () => {
  it('names the size of a picture, so a stand-in can have it when the original stays here', async () => {
    const { as, get, root } = await library({ redistribution: 'none' });
    const [picture] = JSON.parse(readFileSync(join(root, PACK, 'cards/character-orc.card.json'), 'utf8')).source.files;
    const image = await sharp({ create: { width: 48, height: 16, channels: 4, background: '#00000000' } })
      .png()
      .toBuffer();
    writeFileSync(join(root, PACK, '2.0/extracted', picture.path), image);
    as({ agent });
    const lock = (await (await get('lock')).json()) as Lock;
    expect(lock.original).toBe(false);
    expect(lock.files[0]).toMatchObject({ path: picture.path, image: { width: 48, height: 16 } });
  });

  it('is found within the family, sets and packs of a game, as in the library', async () => {
    const { app, as } = await library();
    as({ agent });
    const found = async (query: string) => {
      const response = await app.request(`/api/catalog/assets?kind=model&${query}`);
      const { assets } = (await response.json()) as { assets?: { id: string }[] };
      return [response.status, assets?.some(({ id }) => id === ORC)];
    };
    const game = 'gameFamily=chunky-low-poly';
    expect(await found(game)).toEqual([200, true]);
    expect(await found('gameFamily=pixel-art')).toEqual([200, false]);
    expect(await found(`${game}&gameSet=none&gamePack=missing`)).toEqual([200, false]);
    expect(await found(`${game}&gameSet=none&gamePack=kenney-mini-dungeon`)).toEqual([200, true]);
    expect(await found(Array(101).fill('gamePack=p').join('&'))).toEqual([400, undefined]);
  });
});
