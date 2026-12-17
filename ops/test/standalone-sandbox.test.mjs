import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { prepareSandbox } from '../executor/standalone-sandbox.mjs';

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

test('real CI profiles hide host inputs and isolate the dependency store', { timeout: 90_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'standalone-sandbox-'));
  const home = join(root, 'home');
  const state = join(root, 'state');
  const tree = join(state, 'game');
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
      sandbox = await prepareSandbox(tree, state, { checkout, repo: 'example/lantern', slug: 'lantern' });
    } catch (error) {
      if (String(error).includes('no trusted codex executable')) return t.skip('Codex sandbox unavailable');
      throw error;
    }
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
    for (const profile of ['gamebuilder', 'npminstall', 'gametest']) {
      const gate = run(['sh', '-c', 'test -d "$TMPDIR" && test ! -r "$1/private"', 'sh', checkout], profile);
      assert.equal(gate.status, 0, gate.stderr);
    }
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
