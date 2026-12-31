import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

import { SourceChangeStateSchema, SourceManifestSchema } from '@ogm/contracts';
import { Parser } from 'tar';
import { describe, expect, it } from 'vitest';

import { createCommitApp } from '../src/server.js';
import { base64, changeFixture } from './change-fixture.js';

const TOKEN = 't'.repeat(32);
type Fixture = ReturnType<typeof changeFixture>;

function client(fixture: Fixture, address = '127.0.0.1') {
  const { repos, ...operations } = fixture.context;
  const app = createCommitApp({
    ...{ serviceToken: TOKEN, operations, repos, audit: { append: async () => {} } },
    remoteAddress: () => address,
  });
  return (path: string, authorization = `Bearer ${TOKEN}`) => app.request(path, { headers: { authorization } });
}

async function unpack(response: Response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  const entries = new Map<string, Buffer>();
  const parser = new Parser({
    onReadEntry: (entry) => {
      const chunks: Buffer[] = [];
      entry.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      entry.on('end', () => entries.set(entry.path, Buffer.concat(chunks)));
    },
  });
  await new Promise<void>((resolve, reject) => {
    parser.on('end', () => resolve());
    parser.on('error', reject);
    parser.end(bytes);
  });
  const manifest = SourceManifestSchema.parse(JSON.parse(entries.get('source.json')!.toString('utf8')));
  const content = (path: string) => entries.get(manifest.files.find((file) => file.path === path)!.sha);
  return { bytes: gunzipSync(bytes), entries, manifest, content, paths: manifest.files.map(({ path }) => path) };
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const art = (seed: number) => Buffer.concat([Buffer.from([137, 80, 78, 71, 0, seed]), Buffer.alloc(40_000, seed)]);
const entry = (id: string, path: string, bytes: Buffer, redistribution: 'free' | 'in-build') => ({
  ...{ id, path, sha256: sha256(bytes), source: 'vendored', license: 'CC0-1.0', added: '2026-12-01' },
  rights: { uses: ['in-game'], audience: 'private', redistribution, attribution: null },
});

describe('the source of a game', () => {
  it('is for the API on this host only', async () => {
    const fixture = changeFixture();
    const path = '/internal/games/g_lantern/source?originals=free';
    expect((await client(fixture)(path, 'Bearer wrong')).status).toBe(401);
    expect((await client(fixture, '10.0.0.5')(path)).status).toBe(403);
    expect((await client(fixture)('/internal/games/g_lantern/changes/1', 'Bearer wrong')).status).toBe(401);
    /* Who asks decides about originals, so the caller has to say it. */
    expect((await client(fixture)('/internal/games/g_lantern/source')).status).toBe(400);
  });

  it.each(['g_lantern', 'g_harbour'])('holds the files of %s and nothing else', async (gameId) => {
    const fixture = changeFixture();
    const response = await client(fixture)(`/internal/games/${gameId}/source?originals=all`);
    expect(response.status).toBe(200);
    const source = await unpack(response);
    const own = gameId === 'g_harbour';
    expect(source.manifest).toMatchObject({
      gameId,
      slug: gameId.slice(2),
      commit: own ? fixture.start.own : fixture.start.shared,
    });
    expect(source.paths).toEqual([
      ...(own ? ['.github/workflows/ci.yml'] : []),
      ...['gm.manifest.json', 'package.json', 'src/main.js', 'src/old.js'],
    ]);
    expect(source.content('src/main.js')!.toString()).toBe('one\n');
    /* No repository, owner or address of it is in what leaves. */
    expect(source.bytes.toString('latin1')).not.toMatch(/studio|not yours|github\.com/u);
    expect(JSON.stringify([...response.headers])).not.toMatch(/studio/u);
  });

  it('keeps back the originals whose licence does not let them leave, and says so', async () => {
    for (const [gameId, folder] of [
      ['g_lantern', 'games/lantern/'],
      ['g_harbour', ''],
    ] as const) {
      const fixture = changeFixture();
      const repo = gameId === 'g_harbour' ? fixture.own : fixture.shared;
      const [free, bought, unknown, changed] = [art(1), art(2), art(3), art(4)];
      const assets = [
        entry('t1:pack-a/free@1.0', 'assets/free.png', free, 'free'),
        entry('t1:pack-b/bought@1.0', 'assets/bought.png', bought, 'in-build'),
        entry('t1:pack-c/changed@1.0', 'assets/changed.png', free, 'free'),
      ];
      repo.commit({
        [`${folder}assets.lock.json`]: JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets }),
        [`${folder}assets/free.png`]: free,
        [`${folder}assets/bought.png`]: bought,
        [`${folder}assets/changed.png`]: changed,
        [`${folder}src/unknown.dat`]: unknown,
        [`${folder}src/copy.png`]: bought,
        [`${folder}vendor/core/1/core.tgz`]: art(5),
      });
      const withheld = async (originals: string) => {
        const source = await unpack(await client(fixture)(`/internal/games/${gameId}/source?originals=${originals}`));
        const kept = source.manifest.files.filter((file) => file.withheld);
        for (const { sha } of kept) expect(source.entries.has(sha)).toBe(false);
        return kept.map(({ path }) => path);
      };
      const core = gameId === 'g_harbour' ? [] : ['vendor/core/1/core.tgz'];
      expect(await withheld('free')).toEqual([
        ...['assets/bought.png', 'assets/changed.png', 'src/copy.png', 'src/unknown.dat'],
        ...core,
      ]);
      expect(await withheld('all')).toEqual([]);
    }
  });

  it('keeps back every original when the lock cannot be read', async () => {
    const fixture = changeFixture();
    fixture.own.commit({ 'assets.lock.json': '{', 'assets/free.png': art(1) });
    const source = await unpack(await client(fixture)('/internal/games/g_harbour/source?originals=free'));
    expect(source.manifest.files.filter((file) => file.withheld).map(({ path }) => path)).toEqual(['assets/free.png']);
  });
});

describe('reading a source', () => {
  it('reads a large game from one archive, and by id only what the archive leaves out', async () => {
    const fixture = changeFixture();
    const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`src/part-${i}.js`, `part ${i}\n`]));
    fixture.own.commit({ ...many, '.gitattributes': 'src/old.js export-ignore\n', 'src/long.bin': art(9) });
    fixture.own.calls.length = 0;
    const source = await unpack(await client(fixture)('/internal/games/g_harbour/source?originals=all'));
    expect(source.content('src/part-149.js')!.toString()).toBe('part 149\n');
    expect(source.content('src/old.js')!.toString()).toBe('old\n');
    expect(source.content('src/long.bin')).toEqual(art(9));
    const routes = fixture.own.calls.map(({ route }) => route);
    expect(routes.filter((route) => route.includes('tarball'))).toHaveLength(1);
    expect(routes.filter((route) => route.includes('git/blobs'))).toHaveLength(1);
  });

  it('is prepared for two at a time, until each has been read', async () => {
    const get = client(changeFixture());
    const open = () => get('/internal/games/g_lantern/source?originals=all');
    const [first] = [await open(), await open()];
    const busy = await open();
    expect([busy.status, await busy.json()]).toEqual([503, { error: 'source_busy' }]);
    await first.arrayBuffer();
    expect((await open()).status).toBe(200);
  });

  it('is told apart from GitHub being away', async () => {
    const fixture = changeFixture();
    fixture.context.repos.resolve = async () => Promise.reject(new Error('the repository lookup failed'));
    const response = await client(fixture)('/internal/games/g_lantern/source?originals=all');
    expect([response.status, await response.json()]).toEqual([503, { error: 'source_unavailable' }]);
  });
});

describe('the state of a change', () => {
  const hand = async (fixture: Fixture) => {
    const files = [{ path: 'src/main.js', content: base64('two\n') }];
    const change = { title: 'Gate', description: '', base: fixture.start.shared, files };
    const result = await fixture.run({ kind: 'submit_change', gameId: 'g_lantern', ...change });
    if (!result.ok) throw new Error('refused');
    return result as typeof result & { change: number };
  };

  it('gives the checks with the reasons of a refusal', async () => {
    const fixture = changeFixture();
    const { change, sha } = await hand(fixture);
    const state = async () =>
      SourceChangeStateSchema.parse(
        await (await client(fixture)(`/internal/games/g_lantern/changes/${change}`)).json(),
      );
    expect(await state()).toEqual({
      ...{ change, state: 'open', title: 'Gate', commit: sha },
      checks: ['ogm/boundary', 'required'].map((name) => ({ name, state: 'waiting' })),
    });
    fixture.shared.checks.push(
      { id: 1, name: 'required', status: 'completed', conclusion: 'failure' },
      { id: 3, name: 'required', status: 'completed', conclusion: 'success' },
      { id: 2, name: 'ogm/boundary', status: 'completed', conclusion: 'failure', output: { summary: 'too large' } },
      { id: 4, name: 'extra', status: 'in_progress', conclusion: null },
    );
    expect((await state()).checks).toEqual([
      { name: 'extra', state: 'waiting' },
      { name: 'ogm/boundary', state: 'failed', detail: 'too large' },
      { name: 'required', state: 'passed' },
    ]);
  });

  it('says when main moved under it, and nothing about it once it is closed', async () => {
    const fixture = changeFixture();
    const { change } = await hand(fixture);
    const state = async () => (await client(fixture)(`/internal/games/g_lantern/changes/${change}`)).json();
    fixture.shared.commit({ 'games/secret/plan.txt': 'newer\n' });
    expect(await state()).not.toHaveProperty('moved');
    const head = fixture.shared.commit({ 'games/lantern/src/new.js': 'new\n' });
    expect(await state()).toMatchObject({ state: 'open', moved: { head, changed: ['src/new.js'] } });
    Object.assign(fixture.shared.pulls[0]!, { state: 'closed', merged: true });
    expect(await state()).toMatchObject({ state: 'merged' });
    expect(await state()).not.toHaveProperty('moved');
  });

  it('is not given for a change of another game or a pull request of the studio', async () => {
    const fixture = changeFixture();
    const { change } = await hand(fixture);
    const get = client(fixture);
    expect((await get(`/internal/games/g_secret/changes/${change}`)).status).toBe(404);
    fixture.shared.git(['branch', 'agent/7']);
    fixture.shared.pulls[0]!.head.ref = 'agent/7';
    expect((await get(`/internal/games/g_lantern/changes/${change}`)).status).toBe(404);
    expect((await get('/internal/games/g_lantern/changes/x')).status).toBe(404);
  });
});

describe('the place of a commit', () => {
  it('is on main or not, and before or after another one', async () => {
    const fixture = changeFixture();
    const { shared } = fixture;
    const first = shared.git(['rev-parse', 'main']);
    const second = shared.commit({ 'games/lantern/src/new.js': 'new\n' });
    shared.git(['checkout', '-q', '-b', 'side', first]);
    const aside = shared.commit({ 'games/lantern/src/side.js': 'side\n' });
    const get = client(fixture);
    const place = async (sha: string, after?: string) =>
      (await get(`/internal/games/g_lantern/commits/${sha}${after ? `?after=${after}` : ''}`)).json();
    expect(await place(second)).toEqual({ onMain: true, after: true });
    expect(await place(second, first)).toEqual({ onMain: true, after: true });
    expect(await place(second, second)).toEqual({ onMain: true, after: true });
    expect(await place(first, second)).toEqual({ onMain: true, after: false });
    expect(await place(aside)).toEqual({ onMain: false, after: false });
    expect(await place('f'.repeat(40))).toEqual({ onMain: false, after: false });
    /* From before the game moved to another repository. */
    expect(await place(second, 'f'.repeat(40))).toEqual({ onMain: true, after: true });
  });

  it('is told to the API only, and never guessed when GitHub is away', async () => {
    const fixture = changeFixture();
    const path = `/internal/games/g_lantern/commits/${fixture.start.shared}`;
    expect((await client(fixture)(path, 'Bearer wrong')).status).toBe(401);
    expect((await client(fixture)(`${path}?after=main`)).status).toBe(400);
    expect((await client(fixture)('/internal/games/g_unknown/commits/main')).status).toBe(400);
    expect((await client(fixture)(`/internal/games/g_unknown/commits/${fixture.start.shared}`)).status).toBe(503);
  });
});
