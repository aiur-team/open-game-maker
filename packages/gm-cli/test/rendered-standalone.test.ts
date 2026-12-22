import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { renderStandaloneTemplate } from '@ogm/game-repo-template';
import { assembleCorePin, type CorePinBundle } from '@ogm/game-repo-template/core-pin';
import { corePinDirectory, corePinRecord, writeCorePinRecord } from '@ogm/game-repo-template/core-pin-record';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

const CORE = join(import.meta.dirname, '../../..');
const TEMPLATE = join(CORE, 'packages/game-repo-template/templates/standalone/package.json');

type Layout = 'root' | 'overlay';
let pin: CorePinBundle;

/** npm's answers for the packages in the rendered lock. Installs still use the real registry. */
function stubRegistry(lock: string) {
  const { packages } = parse(lock) as { packages: Record<string, { resolution: { integrity: string } }> };
  vi.stubGlobal('fetch', async (url: string) => {
    const [name, version] = url.replace('https://registry.npmjs.org/', '').split('/').map(decodeURIComponent);
    const entry = packages[`${name}@${version}`];
    if (!entry) return new Response('', { status: 404 });
    return new Response(JSON.stringify({ name, version, dist: { integrity: entry.resolution.integrity } }));
  });
}

/** A rendered game in its own repository, registered on a synthetic host. */
function renderedGame(layout: Layout) {
  const home = tempDir('rendered-standalone-');
  const checkout = join(home, 'game');
  const data = join(home, 'data');
  const envDir = join(home, '.config/ogm/env');
  for (const path of [checkout, data, envDir]) mkdirSync(path, { recursive: true, mode: 0o700 });
  writeFileSync(join(envDir, 'api.env'), `OGM_DATA_DIR=${data}\n`);
  writeFileSync(join(envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${data}\n`);
  writeFileSync(join(data, 'blocklist.txt'), '');
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec(`
    CREATE TABLE games (id TEXT, slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT, visibility TEXT);
    CREATE TABLE user (name TEXT, email TEXT);
    CREATE TABLE allowed_users (email TEXT, added_by TEXT);
    CREATE TABLE qa_users (email TEXT);
    INSERT INTO games VALUES ('g_lantern', 'lantern', '', 'example', 'lantern', 'private', 'private');
  `);
  db.close();

  const upstream = 'return {}\n';
  const { files } = renderStandaloneTemplate({
    slug: 'lantern',
    title: 'Lantern',
    repo: 'example/lantern',
    port: 4210,
    pin,
    ...(layout === 'overlay'
      ? {
          layout,
          upstream: {
            repository: 'https://example.test/original',
            revision: 'b'.repeat(40),
            path: 'game',
            license: 'CC0-1.0',
            files: { 'game/main.lua': createHash('sha256').update(upstream).digest('hex') },
          },
        }
      : {}),
  });
  const write = (path: string, content: string | Uint8Array) => {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), content);
  };
  if (layout === 'overlay') write('game/main.lua', upstream);
  for (const file of files) {
    write(file.path, file.content);
    if (file.mode === '100755') chmodSync(join(checkout, file.path), 0o755);
  }
  const prefix = layout === 'overlay' ? 'ogm/' : '';
  stubRegistry(readFileSync(join(checkout, `${prefix}pnpm-lock.yaml`), 'utf8'));
  git(checkout, 'init', '-q', '-b', 'main');
  git(checkout, 'remote', 'add', 'origin', 'https://github.com/example/lantern.git');
  const commit = () => {
    git(checkout, 'add', '-A');
    git(checkout, 'commit', '-qm', 'fixture');
    git(checkout, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  commit();
  const options = { cwd: join(checkout, prefix), home, env: { ...process.env, OGM_DATA_DIR: data } };
  return {
    packageDir: join(checkout, prefix),
    read: (path: string) => readFileSync(join(checkout, prefix + path)),
    write: (path: string, content: string | Uint8Array) => write(prefix + path, content),
    commit,
    // What `gm games core-pin` writes after it has built the same commit itself.
    record: () => writeCorePinRecord(corePinDirectory(home), corePinRecord(pin.sha, pin.files)),
    check: () => gm(['check', '--json'], options),
    publishCheck: () =>
      gm(['publish', 'lantern', '--check', '--checkout', checkout, '--repo-visibility', 'private'], options),
  };
}

const sdkPath = () => pin.files.find(({ path }) => path.includes('/gm-sdk-'))!.path;
const attacks: [string, (game: ReturnType<typeof renderedGame>) => void, RegExp][] = [
  [
    'an SDK archive one byte off',
    (game) => {
      const bytes = game.read(sdkPath());
      bytes[bytes.length >> 1]! ^= 1;
      game.write(sdkPath(), bytes);
    },
    /gm-sdk-[^ ]+\.tgz does not match the host build/u,
  ],
  [
    'an extra file under vendor/core',
    (game) => game.write('vendor/core/extra.tgz', game.read(sdkPath())),
    /vendor\/core\/extra\.tgz is not in the host build/u,
  ],
  [
    'an archive outside vendor/core',
    (game) => game.write('vendor/sdk.tgz', game.read(sdkPath())),
    /vendor\/sdk\.tgz: file type not allowed/u,
  ],
  [
    'a secret beside the pin record',
    (game) => game.write('vendor/notes.json', `{"token":"ghp_${'x'.repeat(25)}"}\n`),
    /token-like string|sensitive/u,
  ],
];

describe('a genuinely rendered standalone game', () => {
  beforeAll(async () => {
    // Packing rebuilds core, so it gets its own checkout of this commit. Other tests are running from this one.
    const coreRoot = join(tempDir('rendered-core-'), 'core');
    mkdirSync(coreRoot);
    git(coreRoot, 'init', '-q');
    git(coreRoot, 'fetch', '-q', '--depth=1', `file://${CORE}`, 'HEAD');
    git(coreRoot, 'checkout', '-q', '--detach', 'FETCH_HEAD');
    const env = { ...process.env, CI: 'true' };
    execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { cwd: coreRoot, env, stdio: 'pipe' });
    pin = await assembleCorePin({ coreRoot, manifest: JSON.parse(readFileSync(TEMPLATE, 'utf8')) });
  }, 900_000);
  afterAll(() => vi.unstubAllGlobals());

  describe.each<Layout>(['root', 'overlay'])('%s layout', (layout) => {
    it('passes its own scripts, gm check and the publish gates once the host has recorded its core', async () => {
      const game = renderedGame(layout);
      const unrecorded = await game.publishCheck();
      expect(unrecorded.code).toBe(1);
      expect(unrecorded.err.join('\n')).toContain('this host has not built this core pin from core main');
      game.record();
      expect(await game.publishCheck()).toMatchObject({ code: 0, err: [], out: ['release gate passed'] });

      const pnpm = (...args: string[]) =>
        execFileSync('pnpm', args, { cwd: game.packageDir, env: { ...process.env, CI: 'true' }, stdio: 'pipe' });
      pnpm('install', '--frozen-lockfile', '--ignore-workspace');
      for (const script of ['typecheck', 'lint', 'build', 'test']) pnpm('run', script);
      const { out } = await game.check();
      const report = JSON.parse(out.join('\n')) as { checks: { id: string; ok: boolean }[] };
      // The play-area check needs the host's browser sandbox, so its result is not part of this proof.
      expect(report.checks.filter(({ ok }) => !ok)).toEqual([]);
      expect(report.checks.map(({ id }) => id)).toContain('hook-present');
      expect(report).toMatchObject({
        controlErrors: [],
        pixelScaleErrors: [],
        loadingErrors: [],
        preferenceProblems: [],
        imageErrors: [],
        descriptionErrors: [],
      });
    }, 900_000);

    it.each(attacks)(
      'is refused with %s',
      async (_name, attack, reason) => {
        const game = renderedGame(layout);
        game.record();
        attack(game);
        game.commit();
        const result = await game.publishCheck();
        expect(result.code).toBe(1);
        expect(result.err.join('\n')).toMatch(reason);
      },
      120_000,
    );
  });
});
