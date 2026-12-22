import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { prepareSandbox, stageCandidateAssets } from '../executor/standalone-sandbox.mjs';
import { blobBytes, blobHash, fileGrants, writeBlobFixture } from './standalone-input-fixture.mjs';

async function assertSocketHidden(run, runtime) {
  const socket = join(runtime, 'fixture.sock');
  const server = createServer();
  await new Promise((resolve) => server.listen(socket, resolve));
  try {
    const connect = run(
      [
        'node',
        '-e',
        "const s=require('node:net').connect(process.argv[1]);s.on('connect',()=>process.exit(1));s.on('error',()=>process.exit(0));setTimeout(()=>process.exit(1),2000)",
        socket,
      ],
      'gametest',
    );
    assert.equal(connect.status, 0, connect.stderr);
  } finally {
    server.close();
  }
}

function assertReadyRuntime(sandbox, tree, core, run) {
  mkdirSync(join(tree, 'dist'));
  writeFileSync(join(tree, 'dist/index.html'), 'fixture');
  const trusted = join(sandbox.scratch, 'ready-runtime');
  mkdirSync(trusted);
  writeFileSync(join(trusted, 'sentinel'), 'trusted runtime');
  const ready = sandbox.prepareReady(join(tree, 'dist'), trusted);
  const gate = run(
    [
      'sh',
      '-c',
      'test -r dist/index.html && mkdir shots && test -r "$1/sentinel" && test ! -r "$2/private"',
      'sh',
      trusted,
      core,
    ],
    'gametest',
    ready,
  );
  assert.equal(gate.status, 0, gate.stderr);
}

function assertStagedBlob(sandbox, blobs) {
  const { OGM_ASSETS_ROOT, OGM_PUBLISH_STAGED_ASSETS, OGM_BLOB_ROOT, GM_ASSET_CACHE_DIR } = sandbox.env;
  assert.equal(OGM_ASSETS_ROOT, OGM_PUBLISH_STAGED_ASSETS);
  assert.equal(OGM_BLOB_ROOT, join(sandbox.scratch, 'assets', 'blob-store'));
  assert.equal(GM_ASSET_CACHE_DIR, join(sandbox.scratch, 'asset-cache'));
  assert.notEqual(OGM_BLOB_ROOT, blobs);
  assert.equal(readFileSync(join(OGM_BLOB_ROOT, 'blobs/sha256', blobHash), 'utf8'), blobBytes);
}

function otherScratch(state, home) {
  const paths = [join(state.root, 'other-receipt'), join(home, '.local/state/ogm/publish', 'other-game')];
  for (const path of paths) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    writeFileSync(join(path, 'private'), 'another game staging directory');
  }
  return paths;
}

function assertSandboxProfiles(run, checkout, otherRoots) {
  for (const profile of ['gamebuilder', 'npminstall', 'gametest']) {
    const gate = run(
      [
        'sh',
        '-c',
        'test -d "$TMPDIR" && test -r "$OGM_BLOB_ROOT/blobs/sha256/$1" && shift && for path; do test ! -r "$path/private" || exit 1; done',
        'sh',
        blobHash,
        checkout,
        ...otherRoots,
      ],
      profile,
    );
    assert.equal(gate.status, 0, gate.stderr);
  }
}

test('a private candidate build gets the host file grants, a listed one does not', async () => {
  const root = mkdtempSync(join(tmpdir(), 'standalone-grants-'));
  try {
    const [home, tree, blobs] = ['home', 'game', 'blobs'].map((name) => join(root, name));
    for (const path of [home, tree]) mkdirSync(path);
    writeBlobFixture(tree, blobs, home, true, fileGrants);
    const repo = { owner: 'example', name: 'lantern' };
    const game = { gameId: 'g_lantern', slug: 'lantern', repo, repoVisibility: 'private', instanceAudience: 'private' };
    const staged = async (listed) => {
      const scratch = mkdtempSync(join(root, 'scratch-'));
      await stageCandidateAssets(tree, tree, scratch, home, { OGM_BLOB_ROOT: blobs }, { ...game, listed });
      const path = join(scratch, 'assets/.ogm-file-grants.json');
      return existsSync(path) && JSON.parse(readFileSync(path, 'utf8'));
    };
    assert.deepEqual(await staged(false), fileGrants);
    assert.equal(await staged(true), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real CI profiles hide host inputs and isolate the dependency store', { timeout: 90_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'standalone-sandbox-'));
  const home = join(root, 'home');
  const state = { root: join(root, 'state'), dir: join(root, 'state/receipt') };
  const tree = join(state.dir, 'game');
  const checkout = join(root, 'registered-checkout');
  const outside = join(root, 'outside');
  const assets = join(root, 'assets');
  const alias = join(root, 'asset-alias');
  const blobs = join(root, 'blobs');
  const data = join(root, 'data');
  const runtime = join(root, 'host-runtime');
  const core = join(home, 'github/core');
  const sharedStore = join(home, '.local/share/pnpm/store');
  for (const path of [home, tree, checkout, outside, assets, blobs, sharedStore, data, runtime, core])
    mkdirSync(path, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec('create table game_daemons (checkout_path text not null)');
  db.prepare('insert into game_daemons values (?)').run(outside);
  db.close();
  symlinkSync(assets, alias);
  symlinkSync(outside, join(tree, '.gm'));
  writeFileSync(join(assets, 'private'), 'synthetic asset');
  writeFileSync(join(blobs, 'private'), 'synthetic blob');
  writeFileSync(join(checkout, 'private'), 'unverified checkout content');
  writeFileSync(join(outside, 'private'), 'another game');
  writeFileSync(join(core, 'private'), 'core checkout');
  writeBlobFixture(tree, blobs, home, true);
  const otherRoots = otherScratch(state, home);
  const envDir = join(home, '.config/ogm/env');
  const repoHash = createHash('sha256').update('example/lantern').digest('hex');
  const seed = join(home, '.config/ogm/pnpm-ci-store', repoHash, 'lantern');
  mkdirSync(envDir, { recursive: true, mode: 0o700 });
  mkdirSync(seed, { recursive: true, mode: 0o700 });
  writeFileSync(join(envDir, 'api.env'), `OGM_ASSETS_ROOT=${alias}\nOGM_BLOB_ROOT=${blobs}\nOGM_DATA_DIR=${data}\n`);
  const original = { ...process.env };
  process.env.HOME = home;
  process.env.OGM_ENV_DIR = envDir;
  process.env.OGM_DATA_DIR = data;
  process.env.XDG_RUNTIME_DIR = runtime;
  delete process.env.OGM_ASSETS_ROOT;
  delete process.env.OGM_BLOB_ROOT;
  let sandbox;
  try {
    try {
      const registration = {
        gameId: 'g_lantern',
        slug: 'lantern',
        repo: { owner: 'example', name: 'lantern' },
        repoVisibility: 'private',
      };
      sandbox = await prepareSandbox(tree, state, { checkout, repo: 'example/lantern', slug: 'lantern' }, registration);
    } catch (error) {
      if (String(error).includes('no trusted codex executable')) return t.skip('Codex sandbox unavailable');
      throw error;
    }
    assertStagedBlob(sandbox, blobs);
    assert.deepEqual(readdirSync(outside), ['private']);
    const run = (args, profile = 'gameinstall', cwd = tree) =>
      spawnSync(
        sandbox.launcher,
        ['sandbox', '-P', profile, '--sandbox-state-disable-network', '-C', cwd, '--', ...args],
        { cwd, env: sandbox.env, encoding: 'utf8', timeout: 30_000 },
      );
    const probe = run(['true']);
    if (probe.status !== 0) {
      if (/operation not permitted|user namespaces? (?:are )?(?:disabled|unavailable)/iu.test(probe.stderr))
        return t.skip('Codex sandbox cannot launch in this environment');
      if (original.CODEX_CI && /app-server socket directory must be a user-owned directory/iu.test(probe.stderr))
        return t.skip('nested Codex sandbox is unavailable');
      assert.equal(probe.status, 0, probe.stderr);
    }
    const result = run([
      'sh',
      '-c',
      'test ! -r "$1/private" && test ! -r "$2/private" && test ! -r "$3/private" && ! touch "$4/blocked" && touch "$5/allowed" && test ! -r "$6/private" && test ! -r "$7/private"',
      'sh',
      alias,
      assets,
      blobs,
      sharedStore,
      sandbox.store,
      checkout,
      outside,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assertSandboxProfiles(run, checkout, otherRoots);
    assertReadyRuntime(sandbox, tree, core, run);
    await assertSocketHidden(run, runtime);
  } finally {
    sandbox?.cleanup();
    process.env.HOME = original.HOME;
    for (const name of ['OGM_ENV_DIR', 'OGM_DATA_DIR', 'XDG_RUNTIME_DIR', 'OGM_ASSETS_ROOT', 'OGM_BLOB_ROOT']) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  }
});
