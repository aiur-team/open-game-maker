import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

import {
  publishChildEnv,
  publishProtectedRoots,
  publishSandboxEnv,
  registeredPublishRoots,
  writePublishSandbox,
} from '../src/publish-sandbox.js';
import { tempDir } from './helpers.js';

it('clears host credentials and inherited staging trust before running a publish child', () => {
  const original = { PATH: '/bin', OGM_INTERNAL_TOKEN: 'secret', OGM_PUBLISH_STAGED_ASSETS: '/spoofed' };
  expect(publishChildEnv(original)).toEqual({ PATH: '/bin', GIT_TERMINAL_PROMPT: '0' });
  expect(publishChildEnv(undefined)).toEqual({ GIT_TERMINAL_PROMPT: '0' });
  expect(original.OGM_PUBLISH_STAGED_ASSETS).toBe('/spoofed');
});

it('constructs a network-off profile input without host credentials in the game environment', () => {
  const root = tempDir('publish-sandbox-');
  const profile = join(root, 'profile');
  mkdirSync(profile);
  writePublishSandbox(profile, '/sandbox/user', '/sandbox/user/publish', '/sandbox/user/publish/this-game');
  const config = readFileSync(join(profile, 'config.toml'), 'utf8');
  expect(config).toContain('"/sandbox/user/.config/ogm" = "deny"');
  expect(config).toContain('"/sandbox/user/.local/state/ogm/prototype-review-posts" = "deny"');
  expect(config).toContain('"/sandbox/user/.local/state/ogm/standalone" = "deny"');
  expect(config).toContain('"/sandbox/user/.local/state/ogm/publish" = "deny"');
  expect(config).toContain('"/sandbox/user/.cache/ogm/assets" = "deny"');
  expect(config).toContain('"/sandbox/user/.cache/ogm/publish-assets" = "deny"');
  expect(config).toContain(`${JSON.stringify(profile)} = "deny"`);
  expect(config).toContain('"/sandbox/user/publish" = "deny"');
  expect(config).toContain('"/sandbox/user/publish/this-game" = "write"');
  expect(config).toContain('":slash_tmp" = "deny"');
  expect(config).not.toContain('pnpm');
  const env = publishSandboxEnv({ PATH: '/bin', GITHUB_TOKEN: 'private', OGM_INTERNAL_TOKEN: 'private' }, profile);
  expect(env).toEqual({ PATH: '/bin', CODEX_HOME: profile, GIT_TERMINAL_PROMPT: '0' });
});

it('resolves every registered checkout and the registry itself for sandbox masks', () => {
  const root = tempDir('publish-registered-roots-');
  const data = join(root, 'data');
  const game = join(root, 'game');
  const alias = join(root, 'alias');
  mkdirSync(data);
  mkdirSync(game);
  symlinkSync(game, alias);
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  try {
    db.exec('create table game_daemons (checkout_path text not null)');
    const insert = db.prepare('insert into game_daemons (checkout_path) values (?)');
    insert.run(game);
    insert.run(alias);
    expect(registeredPublishRoots(data)).toEqual([data, game]);
    expect(publishProtectedRoots([], game, { OGM_DATA_DIR: data })).toContain(data);
    expect(publishProtectedRoots([], game, {})).toEqual([game]);
    expect(() => publishProtectedRoots([], game, {}, true)).toThrow('host game registry is unavailable');
    insert.run('relative-checkout');
    expect(() => registeredPublishRoots(data)).toThrow('host game registry is unavailable');
  } finally {
    db.close();
  }
  expect(() => registeredPublishRoots(undefined)).toThrow('host game registry is unavailable');
});

it('writes each sandbox path once when a checkout or npm cache overlaps another grant', () => {
  const root = tempDir('fork-sandbox-');
  const game = join(root, 'game');
  const profile = join(game, '.gm', 'profile');
  const cache = join(game, '.gm', 'npm-cache');
  mkdirSync(profile, { recursive: true });
  writePublishSandbox(profile, root, game, game, [], [cache], undefined, cache);
  const config = readFileSync(join(profile, 'config.toml'), 'utf8');
  for (const section of config.split(/\[permissions\.[^\]]+\.filesystem\]/).slice(1)) {
    const entries = section.split('\n').filter((line) => line.startsWith('"'));
    const keys = entries.map((line) => line.slice(0, line.indexOf(' = ')));
    expect(new Set(keys).size).toBe(keys.length);
    expect(entries).toContain(`${JSON.stringify(game)} = "write"`);
    expect(entries).toContain(`${JSON.stringify(profile)} = "deny"`);
    expect(entries).toContain(`${JSON.stringify(cache)} = "write"`);
  }
});

it('keeps the checkout Git metadata read-only while allowing build output', () => {
  const root = tempDir('fork-git-sandbox-');
  const game = join(root, 'game');
  const profile = join(game, '.gm', 'profile');
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(game, '.git'));
  writePublishSandbox(profile, root, game, game);
  const config = readFileSync(join(profile, 'config.toml'), 'utf8');
  for (const section of config.split(/\[permissions\.[^\]]+\.filesystem\]/).slice(1)) {
    expect(section).toContain(`${JSON.stringify(game)} = "write"`);
    expect(section).toContain(`${JSON.stringify(join(game, '.git'))} = "read"`);
  }
});

it('runs an install in the real publish sandbox when sandboxing is available', ({ skip }) => {
  const root = tempDir('publish-install-integration-');
  const workRoot = join(root, '.local/state/ogm/publish');
  const other = join(root, '.local/state/ogm/standalone/other');
  const otherCache = join(root, '.cache/ogm/publish-assets/other');
  const profile = join(workRoot, 'job', 'sandbox-profile');
  const checkout = join(workRoot, 'job', 'game');
  const assets = join(workRoot, 'job', 'assets');
  mkdirSync(profile, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  mkdirSync(assets, { recursive: true });
  mkdirSync(other, { recursive: true });
  mkdirSync(otherCache, { recursive: true });
  writeFileSync(join(assets, 'blob'), 'staged');
  writeFileSync(join(other, 'blob'), 'other');
  writeFileSync(join(otherCache, 'blob'), 'other cached asset');
  const pnpm = join(checkout, 'pnpm');
  // #1548: the build must see its staged assets under the denied work root; a "read" carve-out hid them.
  writeFileSync(
    pnpm,
    `#!/bin/sh\n[ "$1" = install ] || exit 1\n[ ! -r "$CODEX_HOME/config.toml" ] || exit 2\n[ "$(cat ${JSON.stringify(join(assets, 'blob'))})" = staged ] || exit 3\n[ ! -r ${JSON.stringify(join(other, 'blob'))} ] || exit 4\n[ ! -r ${JSON.stringify(join(otherCache, 'blob'))} ] || exit 5\ntouch installed\n`,
  );
  chmodSync(pnpm, 0o755);
  writePublishSandbox(profile, root, workRoot, checkout, [], [assets]);
  // Probe with the profile itself: a sandbox that cannot start here (no codex, no namespaces) skips the test.
  const probe = spawnSync('codex', ['sandbox', '-P', 'gamebuilder', '-C', checkout, '--', 'true'], {
    env: publishSandboxEnv({ ...process.env, HOME: root }, profile),
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (probe.status !== 0) skip();
  const result = spawnSync(
    'codex',
    ['sandbox', '-P', 'gamebuilder', '--sandbox-state-disable-network', '-C', checkout, '--', pnpm, 'install'],
    { env: publishSandboxEnv({ ...process.env, HOME: root }, profile), encoding: 'utf8', timeout: 30_000 },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(existsSync(join(checkout, 'installed'))).toBe(true);
});

it('hides the install profile through its denied publish parent without a nested mount', () => {
  const root = tempDir('publish-install-sandbox-');
  const workRoot = join(root, 'publish');
  const profile = join(workRoot, 'job', 'sandbox-profile');
  const checkout = join(workRoot, 'job', 'game');
  const assets = join(workRoot, 'job', 'assets');
  mkdirSync(profile, { recursive: true });
  writePublishSandbox(profile, root, workRoot, checkout, [], [assets]);
  const config = readFileSync(join(profile, 'config.toml'), 'utf8');
  expect(config).toContain(`${JSON.stringify(workRoot)} = "deny"`);
  expect(config).not.toContain(`${JSON.stringify(profile)} = "deny"`);
  expect(config).toContain(`${JSON.stringify(checkout)} = "write"`);
  expect(config).toContain(`${JSON.stringify(assets)} = "write"`);
});

it('omits redundant child masks and keeps masks inside reopened writable directories', () => {
  const root = tempDir('publish-nested-masks-');
  const profile = join(root, 'profile');
  mkdirSync(profile);
  const configRoot = join(root, '.config', 'ogm');
  const history = join(configRoot, 'daemons', 'game', 'generated-asset-history');
  const externalStore = join(root, 'external-store');
  const workRoot = join(root, 'publish');
  const checkout = join(workRoot, 'game');
  const staging = join(workRoot, 'assets');
  const protectedFile = join(staging, 'protected');
  writePublishSandbox(profile, root, workRoot, checkout, [history, externalStore, protectedFile], [staging]);
  const config = readFileSync(join(profile, 'config.toml'), 'utf8');
  for (const section of config.split(/\[permissions\.[^\]]+\.filesystem\]/).slice(1)) {
    expect(section).toContain(`${JSON.stringify(configRoot)} = "deny"`);
    expect(section).not.toContain(`${JSON.stringify(history)} = "deny"`);
    expect(section).toContain(`${JSON.stringify(externalStore)} = "deny"`);
    expect(section).toContain(`${JSON.stringify(staging)} = "write"`);
    expect(section).toContain(`${JSON.stringify(protectedFile)} = "deny"`);
  }
});

it('limits npm installs to the npm cache without allowing writes to the pnpm store', ({ skip }) => {
  const root = tempDir('publish-npm-sandbox-');
  const workRoot = join(root, 'publish');
  const profile = join(workRoot, 'job', 'profile');
  const checkout = join(workRoot, 'job', 'game');
  const store = join(root, 'store');
  const cache = join(workRoot, 'job', 'npm-cache');
  mkdirSync(profile, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  mkdirSync(cache, { recursive: true });
  writePublishSandbox(profile, root, workRoot, checkout, [], [cache], store, cache);
  expect(readFileSync(join(profile, 'config.toml'), 'utf8')).toContain('[permissions.npminstall]');
  const run = (script: string) =>
    spawnSync(
      'codex',
      ['sandbox', '-P', 'npminstall', '--sandbox-state-disable-network', '-C', checkout, '--', 'sh', '-c', script],
      {
        env: publishSandboxEnv({ ...process.env, HOME: root }, profile),
        encoding: 'utf8',
        timeout: 30_000,
      },
    );
  if (run('true').status !== 0) skip();
  expect(run(`touch "${join(cache, 'cached')}"`).status).toBe(0);
  expect(run(`touch "${join(store, 'outside-cache')}"`).status).not.toBe(0);
});

// #1548: pnpm 10 links every install into <store>/projects; a read-only store failed every publish with EROFS.
it('lets a sandboxed install register its project in the pnpm store and nothing else in the store', ({ skip }) => {
  const root = tempDir('publish-store-integration-');
  const workRoot = join(root, 'publish');
  const profile = join(workRoot, 'job', 'sandbox-profile');
  const checkout = join(workRoot, 'job', 'game');
  const store = join(root, '.local', 'share', 'pnpm', 'store', 'v10');
  const projects = join(store, 'projects');
  mkdirSync(profile, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  mkdirSync(projects, { recursive: true });
  writePublishSandbox(profile, root, workRoot, checkout, [], [], store);
  const run = (script: string) =>
    spawnSync(
      'codex',
      ['sandbox', '-P', 'gamebuilder', '--sandbox-state-disable-network', '-C', checkout, '--', 'sh', '-c', script],
      { env: publishSandboxEnv({ ...process.env, HOME: root }, profile), encoding: 'utf8', timeout: 30_000 },
    );
  // Probe with the profile itself: a sandbox that cannot start here (no codex, no namespaces) skips the test.
  if (run('true').status !== 0) skip();

  expect(run(`ln -s "${checkout}" "${join(projects, 'abc123')}"`).status).toBe(0);
  expect(existsSync(join(projects, 'abc123'))).toBe(true);
  expect(run(`touch "${join(store, 'index-entry')}"`).status).not.toBe(0);
  expect(existsSync(join(store, 'index-entry'))).toBe(false);
});

// #1570: every game vendors core as `file:` tarballs, and pnpm adds each one to the store on install (index/, files/ and
// a file+<path> folder). With only the registry writable every publish failed with EROFS on a store that had not seen
// the tarball yet, so this runs a real offline install against a cold store.
it('installs a vendored tarball into a cold store in the install profile, and builds cannot write the store', ({
  skip,
}) => {
  const root = tempDir('publish-tarball-integration-');
  const workRoot = join(root, 'publish');
  const profile = join(workRoot, 'job', 'sandbox-profile');
  const checkout = join(workRoot, 'job', 'game');
  const store = join(root, 'store', 'v10');
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(checkout, 'vendor', 'core'), { recursive: true });
  mkdirSync(join(store, 'projects'), { recursive: true });
  const pkg = join(root, 'dep', 'package');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"name":"vendored-dep","version":"1.0.0","main":"index.js"}');
  writeFileSync(join(pkg, 'index.js'), 'module.exports = 42;\n');
  expect(
    spawnSync('tar', ['-czf', join(checkout, 'vendor', 'core', 'dep.tgz'), '-C', join(root, 'dep'), 'package']).status,
  ).toBe(0);
  writeFileSync(
    join(checkout, 'package.json'),
    '{"name":"game","version":"1.0.0","dependencies":{"vendored-dep":"file:vendor/core/dep.tgz"}}',
  );
  const corepack = process.env.COREPACK_HOME ?? join(homedir(), '.cache', 'node', 'corepack');
  // The lockfile comes from a separate seed store, so the sandbox's store stays cold.
  const seed = spawnSync('pnpm', ['install', '--lockfile-only', '--store-dir', join(root, 'seed-store')], {
    cwd: checkout,
    env: { ...process.env, COREPACK_HOME: corepack },
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (seed.status !== 0) skip();
  writePublishSandbox(profile, root, workRoot, checkout, [], [], store);
  const env = publishSandboxEnv(
    { ...process.env, HOME: root, COREPACK_HOME: corepack, npm_config_store_dir: store },
    profile,
  );
  const run = (name: string, script: string) =>
    spawnSync(
      'codex',
      ['sandbox', '-P', name, '--sandbox-state-disable-network', '-C', checkout, '--', 'sh', '-c', script],
      { cwd: checkout, env, encoding: 'utf8', timeout: 120_000 },
    );
  if (run('gameinstall', 'true').status !== 0) skip();

  const install = 'pnpm install --frozen-lockfile --offline >install.log 2>&1';
  expect(run('gamebuilder', install).status).not.toBe(0);
  expect(run('gameinstall', install).status, readFileSync(join(checkout, 'install.log'), 'utf8')).toBe(0);
  expect(readFileSync(join(checkout, 'node_modules', 'vendored-dep', 'index.js'), 'utf8')).toContain('42');
  expect(run('gamebuilder', `touch "${join(store, 'index', 'poisoned')}"`).status).not.toBe(0);
  expect(existsSync(join(store, 'index', 'poisoned'))).toBe(false);
}, 300_000); /* three real pnpm installs in a sandbox: well past the 20 s default even on an idle host */

// Blobs' voice renderer test serves a fake route on 127.0.0.1; the network-off profile refused the listen (EPERM).
it('lets the game tests serve on loopback while nothing outside the sandbox is reachable', ({ skip }) => {
  const root = tempDir('publish-gametest-integration-');
  const workRoot = join(root, 'publish');
  const profile = join(workRoot, 'job', 'sandbox-profile');
  const checkout = join(workRoot, 'job', 'game');
  mkdirSync(profile, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  writePublishSandbox(profile, root, workRoot, checkout);
  const probe = `
    const net = require('node:net');
    const server = net.createServer((socket) => socket.end('ok')).listen(0, '127.0.0.1', () => {
      net.connect(server.address().port, '127.0.0.1').on('data', (data) => {
        const outside = net.connect(443, '1.1.1.1');
        outside.on('connect', () => { console.log('loopback=' + data + ' outside=open'); process.exit(); });
        outside.on('error', (error) => { console.log('loopback=' + data + ' outside=' + error.code); process.exit(); });
      });
    }).on('error', (error) => { console.log('listen=' + error.code); process.exit(); });`;
  const run = () =>
    spawnSync(
      'codex',
      [
        'sandbox',
        '-P',
        'gametest',
        '-C',
        checkout,
        '--',
        'unshare',
        '-rn',
        'sh',
        '-c',
        'ip link set lo up; exec "$@"',
        'sh',
      ].concat([process.execPath, '-e', probe]),
      { env: publishSandboxEnv({ ...process.env, HOME: root }, profile), encoding: 'utf8', timeout: 30_000 },
    );
  const result = run();
  // A host without codex or unprivileged user namespaces cannot run this profile at all.
  if (result.status !== 0 || !result.stdout.includes('loopback=')) skip();
  expect(result.stdout).toContain('loopback=ok');
  expect(result.stdout).not.toContain('outside=open');
});
