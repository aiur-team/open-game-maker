import { mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/games/split.js';
import { pinnedCore } from '../src/game-split/build.js';
import { compareBuilds } from '../src/game-split/compare.js';
import { historyFindings, outsideReferences } from '../src/game-split/findings.js';
import { rewriteHistory } from '../src/game-split/history.js';
import { cloneSource, createRepository, releaseCommitMap } from '../src/game-split/source.js';
import { setUp, type SplitOptions } from '../src/game-split/split.js';
import { collectReleaseNotes, resolveReleaseSource } from '../src/publish-release-notes.js';
import { CORE, SHARED, sharedRepository, splitEnvironment } from './game-split-fixture.js';

const temp = () => mkdtempSync(join(tmpdir(), 'ogm-split-'));

function moved() {
  const shared = sharedRepository();
  const work = temp();
  const env = splitEnvironment(shared.dir);
  const source = cloneSource(shared.dir, 'lantern', join(work, 'source.git'), env);
  const history = rewriteHistory(source.git, 'lantern', [source.main, ...source.releases.values()]);
  const git = createRepository(source, history.commits, join(work, 'repo'), env);
  return { shared, source, work, env, git, commits: releaseCommitMap(source, history.commits) };
}

describe('the history of a game moved to its own repository', () => {
  it('puts the game at the root, keeps its shared docs and leaves review evidence behind', () => {
    const { git } = moved();
    expect(git.text(['ls-tree', '-r', '--name-only', 'HEAD']).split('\n')).toEqual([
      'README.md',
      'art/hero.png',
      'docs/decisions.json',
      'docs/lantern/CONTEXT.md',
      'package.json',
      'src/gate.ts',
      'src/main.ts',
      'tests/host.test.ts',
      'tsconfig.json',
    ]);
    const everything = git.text(['log', '--all', '--name-only', '--format=']);
    expect(everything).not.toMatch(/review|evidence|other/u);
  });

  it('keeps the merged pull requests of this game only, with their authors, dates and messages', () => {
    const { git, shared } = moved();
    const log = (run: (args: string[]) => string, ref: string) =>
      run(['log', '-1', '--format=%an %ae %ad %cd%n%B', ref]);
    expect(git.text(['log', '--first-parent', '--format=%s', 'HEAD']).split('\n')).toEqual([
      'Merge pull request #3 from studio/gate',
      'Add the lantern game (#1)',
    ]);
    expect(log(git.text, 'HEAD')).toBe(log((args) => shared.run(...args), shared.merged));
    expect(git.text(['rev-list', '--count', '--all'])).toBe('3');
  });

  it('maps every main-line commit and release to the last commit up to it that touched the game', () => {
    const { git, shared, commits } = moved();
    const [merge, first] = git.text(['rev-list', '--first-parent', 'HEAD']).split('\n');
    expect(commits).toEqual({
      [shared.first]: first,
      [shared.elsewhere]: first,
      [shared.merged]: merge,
      [shared.main]: merge,
    });
  });

  it('lets publish find each earlier release by its stored commit and tag', () => {
    const { git, shared, commits } = moved();
    const move = { oldRepo: SHARED, newRepo: 'studio/lantern', commits, setup: 'e'.repeat(40), file: 'map.json' };
    const release = (args: string[]) => ({ ok: git.ok(args), out: git.ok(args) ? git.text(args) : '', err: '' });
    const head = git.text(['rev-parse', 'HEAD']);
    const base = resolveReleaseSource(release, 'rel_2', shared.elsewhere, 'lantern/v1.0.1', move);
    expect(collectReleaseNotes({ git: release, base, head, repoPath: '' }).map(({ text }) => text)).toEqual([
      'Open the gate',
    ]);
    expect(resolveReleaseSource(release, 'rel_3', shared.merged, 'lantern/v1.1.0', move)).toBe(head);
    expect(git.text(['tag'])).not.toContain('other/');
  });

  it('commits the standalone files without a line in the game’s release notes', async () => {
    const { git, source, work, env } = moved();
    const base = git.text(['rev-parse', 'HEAD']);
    const options = { slug: 'lantern', newRepo: 'studio/lantern', build: false, env } as unknown as SplitOptions;
    expect(await setUp(source, git, options, work)).toBe(CORE);
    const head = git.text(['rev-parse', 'HEAD']);
    expect(git.text(['diff', '--name-only', base, head]).split('\n')).toContain('.github/workflows/ci.yml');
    expect(git.text(['status', '--porcelain'])).toBe('');
    const release = (args: string[]) => ({ ok: git.ok(args), out: git.ok(args) ? git.text(args) : '', err: '' });
    expect(collectReleaseNotes({ git: release, base, head, repoPath: '' })).toEqual([]);
  });
});

describe('what a move has to deal with first', () => {
  it('names every way out of the folder: imports, scripts, settings and links', () => {
    const { shared, env } = moved();
    symlinkSync('../../scripts', join(shared.dir, 'games/lantern/shared'));
    symlinkSync('src', join(shared.dir, 'games/lantern/source'));
    shared.commit('Reach out', {
      'games/lantern/package.json': '{ "scripts": { "a": "node ../../scripts/a.mjs", "b": "node ./b.mjs" } }',
      'games/lantern/src/deep/near.ts': "import '../main.js';\nopen('games/lantern/src/main.ts');\n",
    });
    const source = cloneSource(shared.dir, 'lantern', join(temp(), 'source.git'), env);
    const { commits } = rewriteHistory(source.git, 'lantern', [source.main]);
    expect(outsideReferences(source.git, commits.get(source.main)!, 'lantern')).toEqual({
      outside: [
        { path: 'package.json:1', detail: '../../scripts/a.mjs' },
        { path: 'shared', detail: 'a link to ../../scripts' },
        { path: 'tests/host.test.ts:1', detail: '../../../scripts/host.mjs' },
        { path: 'tsconfig.json:1', detail: '../../tsconfig.base.json' },
      ],
      oldPaths: [{ path: 'src/deep/near.ts:2', detail: 'games/lantern/src/main.ts' }],
    });
  });

  it('works in its own clone even when the caller’s GIT_DIR names another repository', () => {
    const shared = sharedRepository();
    const other = sharedRepository();
    const before = other.run('for-each-ref');
    const env = { ...splitEnvironment(shared.dir), GIT_DIR: join(other.dir, '.git'), GIT_WORK_TREE: other.dir };
    const source = cloneSource(shared.dir, 'lantern', join(temp(), 'source.git'), env);
    const { commits } = rewriteHistory(source.git, 'lantern', [source.main]);
    createRepository(source, commits, join(temp(), 'repo'), env);
    expect(other.run('for-each-ref')).toBe(before);
    expect(other.run('status', '--porcelain')).toBe('');
  });

  it('finds credentials and library files anywhere in the new history', async () => {
    const { git, shared } = moved();
    const secret = `ghp_${'a1'.repeat(12)}`;
    shared.commit('Leak', { 'games/lantern/src/key.ts': `export const key = '${secret}';\n` });
    shared.commit(`Remove ${secret}`, { 'games/lantern/src/key.ts': 'export const key = 1;\n' });
    const source = cloneSource(shared.dir, 'lantern', join(temp(), 'source.git'), splitEnvironment(shared.dir));
    const { commits } = rewriteHistory(source.git, 'lantern', [source.main]);
    const leaked = createRepository(source, commits, join(temp(), 'repo'), splitEnvironment(shared.dir));
    const library = temp();
    mkdirSync(join(library, 'packs', 'castle'), { recursive: true });
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    writeFileSync(join(library, 'packs', 'castle', 'knight.png'), git.bytes(['show', 'HEAD:art/hero.png']));
    const found = await historyFindings(leaked, library);
    expect(found.secrets).toMatchObject([{ detail: 'a credential in the commit message' }, { path: 'src/key.ts' }]);
    expect(JSON.stringify(found)).not.toContain(secret);
    expect(found.packFiles).toMatchObject([{ path: 'art/hero.png' }]);
    expect((await historyFindings(git, library)).secrets).toEqual([]);
  });
});

describe('gm games split', () => {
  const split = async (flags: Record<string, unknown>) => {
    const shared = sharedRepository();
    const out = temp();
    const pulls = [
      { number: 7, title: 'Brighter lantern', files: [{ path: 'games/lantern/src/main.ts' }] },
      { number: 8, title: 'More rain', files: [{ path: 'games/other/rain.ts' }] },
    ];
    const lines: string[] = [];
    const context = {
      ...{ cwd: out, home: temp(), assetsRoot: null, blobRoot: null, blocklistFile: null, json: true },
      env: splitEnvironment(shared.dir, pulls),
      out: (line: string) => lines.push(line),
      err: () => {},
    } as unknown as GmContext;
    const all = { source: shared.dir, repo: 'studio/lantern', 'game-id': 'game_1', out, 'skip-build': true, ...flags };
    const before = shared.run('for-each-ref');
    const code = await command.run(context, ['lantern'], all);
    expect(shared.run('for-each-ref')).toBe(before);
    return { code, out, shared, report: JSON.parse(lines.join('\n')) };
  };

  it('reports a dry run and keeps nothing else', async () => {
    const { code, out, shared, report } = await split({});
    expect(code).toBe(0);
    expect(report).toMatchObject({
      oldRepo: SHARED,
      newRepo: 'studio/lantern',
      oldMain: shared.main,
      core: CORE,
      commits: { read: 7, written: 3 },
      releases: { tags: 3, mapped: 3, unmapped: [], published: 'unknown' },
      dropped: { files: 3 },
      outside: [{ path: 'tests/host.test.ts:1', detail: '../../../scripts/host.mjs' }],
      pulls: [{ number: 7, title: 'Brighter lantern' }],
      secrets: [],
      packFiles: null,
      gate: null,
      build: null,
    });
    expect(report.added).toContain('AGENTS.md');
    expect(readdirSync(out)).toEqual(['lantern-report.json']);
  });

  it('refuses to keep a result it has not compared', async () => {
    await expect(split({ apply: true })).rejects.toThrow('--apply needs the build comparison');
  });
});

describe('the build comparison', () => {
  const build = (files: Record<string, string | Buffer>) => {
    const dir = temp();
    mkdirSync(join(dir, 'assets'));
    for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
    return dir;
  };

  it('ignores chunk hashes and build times, and explains every other difference', () => {
    const same = { 'index.html': '<script src="assets/main-AAAAAAAA.js">', 'info.json': '"2026-01-01T00:00:00.000Z"' };
    const before = build({
      ...same,
      'assets/main-AAAAAAAA.js': 'play()',
      'text.txt': 'games/lantern',
      'gone.txt': '',
      'art.bin': Buffer.from([0, 1]),
    });
    const after = build({
      'index.html': '<script src="assets/main-BBBBBBBB.js">',
      'info.json': '"2026-02-02T00:00:00.000Z"',
      'assets/main-BBBBBBBB.js': 'play()',
      'text.txt': 'lantern',
      'new.txt': '',
      'art.bin': Buffer.from([0, 2]),
    });
    const { files, stampsOnly, differences } = compareBuilds(before, after);
    expect(files).toBe(6);
    expect(stampsOnly).toEqual(['index.html', 'info.json']);
    expect(differences.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: 'art.bin', reason: 'binary content differs (2 and 2 bytes)' },
      { path: 'gone.txt', reason: 'only in the old build' },
      { path: 'new.txt', reason: 'only in the new build' },
      { path: 'text.txt', reason: 'text differs: "games/lantern" became "lantern"' },
    ]);
  });
});

it('does not take a word for a chunk hash, or bytes that are not text for equal', () => {
  const build = (name: string, bytes: number[]) => {
    const dir = temp();
    writeFileSync(join(dir, name), 'hero');
    writeFileSync(join(dir, 'level.bin'), Buffer.from(bytes));
    return dir;
  };
  const { stampsOnly, differences } = compareBuilds(
    build('hero-standing.png', [0xff, 0x81]),
    build('hero-portrait.png', [0xfe, 0x82]),
  );
  expect(stampsOnly).toEqual([]);
  expect(differences.map(({ path }) => path).sort()).toEqual(['hero-portrait.png', 'hero-standing.png', 'level.bin']);
});

it('needs exactly one pinned core commit', () => {
  const pin = (short: string) => `file:../../vendor/core/${short}/gm-sdk.tgz`;
  expect(pinnedCore(JSON.stringify({ dependencies: { '@gm/sdk': pin(CORE), zod: '4.6.7' } }))).toEqual({
    short: CORE,
    packages: ['@gm/sdk'],
  });
  const two = { dependencies: { '@gm/sdk': pin(CORE) }, devDependencies: { '@ogm/contracts': pin('ba9876543210') } };
  expect(() => pinnedCore(JSON.stringify(two))).toThrow('exactly one core commit');
  expect(() => pinnedCore('{}')).toThrow('not none');
});
