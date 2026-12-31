import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';

import { serve } from '@hono/node-server';
import { buildIndex, writeIndex } from '@ogm/asset-cards';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { ORC, preparedLibrary, SHEET, WALL } from '../../../../packages/gm-cli/test/assets-fixture.js';
import { gm } from '../../../../packages/gm-cli/test/helpers.js';
import { modelStandIn } from '../../../../packages/gm-cli/src/library-app/model-stand-in.js';
import { setOriginalsSetting } from '../../src/asset-originals/policy.js';
import { publishCatalog } from '../publish-catalog.js';

/*
 * #4694: `gm assets` on a machine without the asset library, against the app itself. What the library's own machine
 * says is the measure: the same results, the same lock.
 */
const PACK = 'packs/kenney-mini-dungeon';
const NEW_LOCK = ['--family', 'chunky-low-poly', '--pov', 'iso'];
type Fixture = Awaited<ReturnType<(typeof import('../agents.fixture.js'))['agentFixture']>>;

let root: string;
let app: Fixture;
let origin: string;
let close: () => void;

/** The pack may not be passed on; its files are real, so that a game can be built from them. */
async function restrictedLibrary(): Promise<string> {
  const library = preparedLibrary();
  writeFileSync(join(library, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const collection = join(library, PACK, 'collection.card.json');
  writeFileSync(collection, readFileSync(collection, 'utf8').replaceAll('"free"', '"none"'));
  const picture = (width: number, height: number, background: string) =>
    sharp({ create: { width, height, channels: 4, background } })
      .png()
      .toBuffer();
  const put = (path: string, bytes: Buffer) => {
    mkdirSync(dirname(join(library, path)), { recursive: true });
    writeFileSync(join(library, path), bytes);
  };
  const extracted = `${PACK}/2.0/extracted`;
  put(`${extracted}/Spritesheets/character-sheet.png`, await picture(16, 8, '#30a030'));
  const index = await buildIndex(library);
  const orc = index.cards.find(({ id }) => id === ORC)!;
  put(orc.previews!.thumb!, await picture(256, 256, '#a03030'));
  put(`${extracted}/Models/GLB format/character-orc.glb`, await modelStandIn(orc, await picture(8, 8, '#a03030')));
  await writeIndex(library, index);
  await publishCatalog(library, index);
  return library;
}

beforeAll(async () => {
  root = await restrictedLibrary();
  vi.stubEnv('OGM_ASSETS_ROOT', root);
  app = await (await import('../agents.fixture.js')).agentFixture();
  const server = serve({ fetch: app.app.fetch, hostname: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
}, 120_000);

afterAll(() => {
  close();
  vi.unstubAllEnvs();
});

async function machine() {
  const home = testTempDir('gm-machine-');
  const cwd = testTempDir('gm-machine-game-');
  const { token, headers } = await app.agent();
  const env = { OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: origin };
  const read = (path: string) => JSON.parse(readFileSync(join(cwd, path), 'utf8'));
  return {
    cwd,
    headers,
    read,
    here: (...args: string[]) => gm(args, { cwd, home, env }),
    /** The same command where the library is. */
    there: (args: string[], folder = cwd) => gm(args, { cwd: folder, home, env: { OGM_ASSETS_ROOT: root } }),
  };
}

const ids = (rows: string[]) => rows.map((row) => (JSON.parse(row) as { id: string }).id);

describe('gm assets on a machine without the library', { timeout: 120_000 }, () => {
  it.each([
    ['orc'],
    ['character', '--kind', 'model'],
    ['--kind', 'model', '--limit', '1', '--offset', '1'],
    ['--pack', 'kenney-mini-dungeon', '--use', 'all', '--limit', '50'],
    ['wall', '--rights', 'cc0'],
    ['nothing-is-called-this'],
  ])('finds what the library finds: %s %s %s %s %s %s', async (...query) => {
    const { here, there } = await machine();
    const args = ['assets', 'search', ...query.filter((word) => word !== undefined), '--json'];
    const [app, library] = [await here(...args), await there(args)];
    expect([app.code, app.err]).toEqual([0, []]);
    expect(ids(app.out)).toEqual(ids(library.out));
  });

  it('stays in the style family of the game, like the library', async () => {
    const { cwd, here } = await machine();
    const lock = { version: 1, family: 'pixel-art', pov: 'side', assets: [] };
    writeFileSync(join(cwd, 'assets.lock.json'), JSON.stringify(lock));
    expect((await here('assets', 'search', 'orc', '--json')).out).toEqual([]);
    const other = await here('assets', 'search', 'orc', '--any-family', '--reason', 'a contrast', '--json');
    expect(ids(other.out)).toContain(ORC);
  });

  it('says what an asset is and shows its preview', async () => {
    const { cwd, here } = await machine();
    const info = await here('assets', 'info', ORC);
    expect([info.code, info.err]).toEqual([0, []]);
    expect(info.out[0]).toMatch(/character-orc@2\.0 {2}model\/character {2}0\.78x0\.78x0\.33m {2}374tris {2}rig:/);
    const unknown = await here('assets', 'info', 't1:kenney-mini-dungeon/none@2.0');
    expect([unknown.code, unknown.err.join()]).toEqual([2, expect.stringContaining('unknown card id')]);
    const sheet = await here('assets', 'sheet', ORC, SHEET, '--out', 'look.png');
    expect([sheet.code, sheet.err]).toEqual([0, []]);
    const pixels = await sharp(join(cwd, 'look.png')).extract({ left: 100, top: 100, width: 1, height: 1 }).raw();
    expect([...(await pixels.toBuffer())].slice(0, 3)).toEqual([0xa0, 0x30, 0x30]);
  });
});

describe('a game made on a machine without the library', { timeout: 120_000 }, () => {
  it('builds a game with stand-ins under licence, and with the originals under members', async () => {
    const { cwd, here, read, there } = await machine();
    setOriginalsSetting(app.deps.db, 'licence');
    const used = await here('assets', 'use', SHEET, ORC, ...NEW_LOCK);
    expect(used.code).toBe(0);
    expect(used.err).toHaveLength(2);
    for (const id of [SHEET, ORC])
      expect(used.err.join('\n')).toMatch(new RegExp(`${id}.*cannot be published.*--rights cc0.*members.*use ${id}`));

    const withLibrary = testTempDir('gm-with-library-');
    expect((await there(['assets', 'use', SHEET, ORC, ...NEW_LOCK], withLibrary)).code).toBe(0);
    for (const file of ['assets.lock.json', 'CREDITS.md'])
      expect(readFileSync(join(cwd, file), 'utf8')).toBe(readFileSync(join(withLibrary, file), 'utf8'));

    const build = await here('build', 'assets');
    expect([build.code, build.err.filter((line) => line.includes('stand-in'))]).toEqual([
      0,
      [expect.any(String), expect.any(String)],
    ]);
    const { assets } = read('public/assets/manifest.json');
    expect(assets[ORC]).toMatchObject({
      standIn: true,
      bounds: [0.78, 0.333, 0.78].map((side) => expect.closeTo(side)),
    });
    expect(assets[SHEET]).toMatchObject({ standIn: true, meta: { sprite: { drawn_view: 'iso' } } });
    const [file] = Object.values(assets[SHEET].file) as string[];
    expect(await sharp(join(cwd, 'public', file!)).metadata()).toMatchObject({ width: 16, height: 8 });

    expect((await here('check', 'assets')).code).toBe(0);
    const publish = await here('check', 'assets', '--publish');
    expect(publish.code).toBe(1);
    for (const id of [SHEET, ORC])
      expect(publish.err.join('\n')).toMatch(new RegExp(`${id} {2}stand-in .*cc0.*members`));

    // The studio checks the finished build with its own library, whatever the sender's `gm` said.
    writeFileSync(join(cwd, 'public/assets.lock.json'), readFileSync(join(cwd, 'assets.lock.json')));
    const artifact = ['check', 'assets', '--publish', '--artifact'];
    const refused = await there(artifact, join(cwd, 'public'));
    expect([refused.code, refused.err.length]).toEqual([1, 2]);
    expect(refused.err.join('\n')).toContain(`${ORC}  stand-in`);

    setOriginalsSetting(app.deps.db, 'members');
    expect(await here('assets', 'use', SHEET, ORC)).toEqual({ code: 0, out: [], err: [] });
    // A build adds files to the folder and takes none away, so the stand-ins of the last one go first.
    rmSync(join(cwd, 'public/a'), { recursive: true });
    expect((await here('build', 'assets')).err.join()).not.toContain('stand-in');
    expect(read('public/assets/manifest.json').assets[ORC]).not.toHaveProperty('standIn');
    expect((await here('check', 'assets', '--publish')).err).toEqual([]);
    expect((await there(artifact, join(cwd, 'public'))).err).toEqual([]);
  });

  it('refuses what the app refuses, and names the way back when the sign-in ended', async () => {
    const { cwd, headers, here } = await machine();
    const none = 't1:kenney-mini-dungeon/none@2.0';
    const unknown = await here('assets', 'use', WALL, none, ...NEW_LOCK);
    expect([unknown.code, unknown.err.join()]).toEqual([2, expect.stringMatching(/none@2\.0 {2}unknown-id/)]);
    expect(existsSync(join(cwd, 'assets.lock.json'))).toBe(false);

    expect((await app.send('/me/agent', headers, undefined, 'DELETE')).status).toBe(204);
    for (const args of [
      ['search', 'orc'],
      ['info', ORC],
      ['sheet', ORC],
      ['use', ORC, ...NEW_LOCK],
    ]) {
      const ended = await here('assets', ...args);
      expect([ended.code, ended.err.join()]).toEqual([2, expect.stringMatching(/ended or expired.*gm login/)]);
    }
    expect(existsSync(join(cwd, 'assets.lock.json'))).toBe(false);
  });
});
