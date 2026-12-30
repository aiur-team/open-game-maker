import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { CatalogAsset } from '@ogm/asset-cards';
import { describe, expect, it } from 'vitest';

import { fakeApp, filesBelow } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

/*
 * What can go wrong between `gm assets` and the app that has the library (#4694). The same commands against the real
 * app are in services/api/test/asset-originals/gm.test.ts.
 */
const ID = 't1:tiny-pack/hero@1.0';
const TOKEN = `oga1.agt_01KDN0000000000000000000A1.${'a'.repeat(43)}`;
const NEW_LOCK = ['--family', 'pixel-art', '--pov', 'side'];
const PRIMARY = Buffer.from('the primary file');
const COMPANION = Buffer.from('the companion file');
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const api = (id: string, rest = '') => `GET /api/catalog/assets/${encodeURIComponent(id)}${rest}`;

const assetOf = (id: string, over: Partial<CatalogAsset> = {}) => ({
  id,
  title: 'Hero',
  kind: 'sprite',
  pack: { id: 'tiny-pack', vendor: 'V', title: 'Tiny', storeUrl: null },
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
  aiGenerated: false,
  style: 'pixel-art',
  tags: [],
  previews: {},
  usedIn: [],
  clips: [],
  ...over,
});

const lockOf = (id: string, path = 'hero.png', companion = 'parts/arm.png') => ({
  original: true,
  entry: {
    id,
    path,
    sha256: hash(PRIMARY),
    files: [{ path: companion, sha256: hash(COMPANION) }],
    source: 'library',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    credit: { pack: 'tiny-pack', title: 'Tiny', licenseSource: 'x', attribution: 'none', source: { label: 'V' } },
    added: '2026-12-29',
  },
  files: [
    { path, sha256: hash(PRIMARY), bytes: PRIMARY.length },
    { path: companion, sha256: hash(COMPANION), bytes: COMPANION.length },
  ],
});

const whole = (bytes: Buffer) => (response: ServerResponse) => {
  response.writeHead(200, { 'content-length': bytes.length });
  response.end(bytes);
};
/** The connection ends in the middle of the file. */
const cut = (bytes: Buffer) => (response: ServerResponse) => {
  response.writeHead(200, { 'content-length': bytes.length });
  response.write(bytes.subarray(0, 4), () => response.destroy());
};

async function machine() {
  const app = await fakeApp();
  app.state.live.add(TOKEN);
  const { answers, raw } = app.state;
  const serve = (id: string, lock: ReturnType<typeof lockOf> = lockOf(id), asset = assetOf(id)) => {
    answers[api(id)] = [200, asset];
    answers[api(id, '/lock')] = [200, lock];
    raw[api(id, `/files/${hash(PRIMARY)}`)] = whole(PRIMARY);
    raw[api(id, `/files/${hash(COMPANION)}`)] = whole(COMPANION);
  };
  serve(ID);
  const [cwd, home] = [tempDir('gm-app-game-'), tempDir('gm-app-home-')];
  const env = { OGM_AGENT_TOKEN: TOKEN, OGM_APP_ORIGIN: app.origin };
  const run = async (...argv: string[]) => {
    const { code, out, err } = await gm(['assets', ...argv], { cwd, home, env });
    return { code, out, text: err.join('\n') };
  };
  const asked = (line: string) => app.state.requests.filter((request) => request.line === line).length;
  return { ...app, cwd, home, run, serve, asked, hasLock: () => existsSync(join(cwd, 'assets.lock.json')) };
}

describe('gm assets without a library on this machine', () => {
  it('names the sign-in when there is none', async () => {
    for (const args of [
      ['search', 'hero'],
      ['info', ID],
      ['sheet', ID],
      ['use', ID, ...NEW_LOCK],
    ]) {
      const { code, err } = await gm(['assets', ...args], { home: tempDir() });
      expect([code, err.join()]).toEqual([2, expect.stringMatching(/no asset library.*gm login --app/)]);
    }
  });

  it('changes nothing in the game when there is no network', async () => {
    const { run, hasLock } = await machine();
    const env = { OGM_AGENT_TOKEN: TOKEN, OGM_APP_ORIGIN: 'http://127.0.0.1:1' };
    const cwd = tempDir();
    for (const args of [
      ['search', 'hero'],
      ['info', ID],
      ['sheet', ID],
      ['use', ID, ...NEW_LOCK],
    ]) {
      const { code, err } = await gm(['assets', ...args], { cwd, home: tempDir(), env });
      expect([code, err.join()]).toEqual([1, expect.stringMatching(/^no answer from http:\/\/127\.0\.0\.1:1\//)]);
    }
    expect(filesBelow(cwd)).toEqual([]);
    /* With a network again, the same command does it. */
    expect(await run('use', ID, ...NEW_LOCK)).toEqual({ code: 0, out: [], text: '' });
    expect(hasLock()).toBe(true);
  });

  it('tries a download that breaks off again, and never keeps half a file', async () => {
    const { state, run, hasLock, home, asked } = await machine();
    const [first, second] = [PRIMARY, COMPANION].map((bytes) => api(ID, `/files/${hash(bytes)}`)) as [string, string];
    state.raw[second] = cut(COMPANION);
    const broken = await run('use', ID, ...NEW_LOCK);
    expect([broken.code, broken.text]).toEqual([1, expect.stringMatching(/download from .* broke off 3 times/)]);
    expect([hasLock(), asked(first), asked(second)]).toEqual([false, 1, 3]);
    const kept = () => filesBelow(join(home, '.cache/ogm/library')).map(({ text }) => text);
    expect(kept()).toEqual([PRIMARY.toString()]);

    /* It goes on where it broke off, and one more break is not the end. */
    state.raw[second] = (response) => {
      cut(COMPANION)(response);
      state.raw[second] = whole(COMPANION);
    };
    expect((await run('use', ID, ...NEW_LOCK)).code).toBe(0);
    expect([hasLock(), asked(first), asked(second)]).toEqual([true, 1, 5]);
    expect(kept().sort()).toEqual([COMPANION.toString(), PRIMARY.toString()]);
  });

  it('takes only the bytes that the lock names, and only into its own folder', async () => {
    const { state, run, serve, hasLock, home } = await machine();
    state.raw[api(ID, `/files/${hash(PRIMARY)}`)] = whole(Buffer.from('something else'));
    expect((await run('use', ID, ...NEW_LOCK)).text).toContain('sent other bytes');
    for (const path of ['../../outside.png', '/outside.png', 'a//outside.png']) {
      serve(ID, lockOf(ID, 'hero.png', path));
      const { code } = await run('use', ID, ...NEW_LOCK);
      expect([path, code]).toEqual([path, 1]);
    }
    expect(hasLock()).toBe(false);
    expect(filesBelow(home).filter(({ path }) => path.includes('outside'))).toEqual([]);
  });
});

describe('gm assets use without a library on this machine', () => {
  it('refuses an asset that has neither an original nor a stand-in for this machine', async () => {
    const { run, serve, cwd } = await machine();
    const font = 't1:tiny-pack/letters@1.0';
    serve(font, { ...lockOf(font, 'letters.ttf'), original: false }, assetOf(font, { kind: 'font' }));
    const all = await run('use', font, ID, ...NEW_LOCK);
    expect([all.code, all.text]).toEqual([2, expect.stringMatching(/letters@1\.0 {2}missing-file.*--rights cc0/)]);
    expect(existsSync(join(cwd, 'assets.lock.json'))).toBe(false);
    expect((await run('use', font, ID, '--partial', ...NEW_LOCK)).code).toBe(2);
    const lock = JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')) as { assets: { id: string }[] };
    expect(lock.assets.map(({ id }) => id)).toEqual([ID]);
  });

  it('keeps to the style family of the game unless a reason is given, and keeps the game’s load phase', async () => {
    const { run, cwd } = await machine();
    const lock = { version: 1, family: 'chunky-low-poly', pov: 'iso', assets: [] };
    writeFileSync(join(cwd, 'assets.lock.json'), JSON.stringify(lock));
    const refused = await run('use', ID);
    expect([refused.code, refused.text]).toEqual([2, expect.stringContaining('family-mismatch')]);
    expect((await run('use', ID, '--exception', 'a contrast')).code).toBe(0);

    /* The game's own choice of when it loads the asset stays when the command is run again for the original. */
    const file = join(cwd, 'assets.lock.json');
    const written = JSON.parse(readFileSync(file, 'utf8')) as { assets: object[] };
    writeFileSync(file, JSON.stringify({ ...written, assets: [{ ...written.assets[0], phase: 'lazy:boss' }] }));
    expect((await run('use', ID, '--exception', 'a contrast')).code).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ assets: [{ id: ID, phase: 'lazy:boss' }] });
  });

  it('says that the build and the check need the files of an asset that is not here', async () => {
    const { run, cwd, origin } = await machine();
    await run('use', ID, ...NEW_LOCK);
    const other = { cwd, home: tempDir(), env: { OGM_AGENT_TOKEN: TOKEN, OGM_APP_ORIGIN: origin } };
    for (const command of ['check', 'build']) {
      const { code, err } = await gm([command, 'assets'], other);
      expect([command, code, err.join()]).toEqual([command, 1, expect.stringContaining(`gm assets use ${ID}`)]);
    }
  });
});

describe('gm assets search without a library on this machine', () => {
  it('searches within the scope of the game, page by page', async () => {
    const { state, run, cwd } = await machine();
    execFileSync('git', ['init', '-q', cwd]);
    mkdirSync(join(cwd, 'games/star-garden'), { recursive: true });
    mkdirSync(join(cwd, 'docs/star-garden'), { recursive: true });
    writeFileSync(join(cwd, 'games/star-garden/gm.manifest.json'), '{}');
    const none = { artists: [], packs: [], styles: [], subpacks: [] };
    const scope = { version: 1, include: { ...none, packs: ['tiny-pack'] }, exclude: none };
    writeFileSync(join(cwd, 'docs/star-garden/assets.scope.json'), JSON.stringify(scope));
    state.answers['GET /api/catalog/packs'] = [
      200,
      { packs: ['tiny-pack', 'big-pack'].map((id) => ({ id, artist: null, styles: [], subpacks: [] })) },
    ];
    const page = 'GET /api/catalog/assets?q=hero&use=in-game&limit=100';
    const other = (at: number) => assetOf(`t1:big-pack/hero-${at}@1.0`);
    state.answers[page] = [200, { assets: [other(1), assetOf(ID), other(2)], nextCursor: 'next', matches: {} }];
    const last = 't1:tiny-pack/hero-last@1.0';
    state.answers[`${page}&cursor=next`] = [200, { assets: [other(3), assetOf(last)], nextCursor: null, matches: {} }];
    const found = await run('search', 'hero', '--game', 'star-garden', '--json');
    expect(found.text).toBe('');
    expect(found.out.map((row) => (JSON.parse(row) as { id: string }).id)).toEqual([ID, last]);
    const one = await run('search', 'hero', '--game', 'star-garden', '--limit', '1');
    expect([one.out.length, one.text]).toEqual([1, '']);
  });

  it('names the filters that only the library itself has', async () => {
    const { run } = await machine();
    const { code, text } = await run('search', 'hero', '--rig-id', 'rig:1');
    expect([code, text]).toEqual([2, expect.stringMatching(/--rig-id needs the asset library itself/)]);
  });

  it('translates the kinds of cards to those of the catalogue', async () => {
    const { state, run } = await machine();
    const answer: [number, unknown] = [200, { assets: [assetOf(ID)], nextCursor: null, matches: {} }];
    for (const [kind, query] of [
      ['model/kit', 'kind=model&type=kit'],
      ['audio/music/loop', 'kind=music&type=loop'],
      ['audio', 'kind=music&kind=sfx&kind=voice'],
      ['vfx', 'kind=effect'],
    ]) {
      state.answers[`GET /api/catalog/assets?${query}&use=in-game&limit=10`] = answer;
      expect([kind, (await run('search', '--kind', kind!)).code]).toEqual([kind, 0]);
    }
    expect((await run('search', '--kind', 'poem')).text).toContain('unknown kind "poem"');
  });
});
