/* eslint-disable no-restricted-properties -- the sandbox runs with the tools of this machine */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { expect, it, onTestFinished } from 'vitest';

import { assertInLimits, closedCommand, toolPaths, writeClosedSandbox } from '../src/publish-closed-sandbox.js';
import { OutsideWork } from '../src/publish-outside.js';
import { publishSandboxEnv } from '../src/publish-sandbox.js';
import { tempDir } from './helpers.js';

const PROFILES = ['gameassets', 'gameinstall', 'npminstall', 'gamebuilder', 'gametest'];
const LIMITS = { maxBytes: 1024 ** 3, minFreeBytes: 0 };

function job(entries = 0) {
  const root = tempDir('gm-closed-');
  const home = join(root, 'home');
  const scratch = join(home, '.local/state/ogm/publish/job');
  const at = {
    ...{ work: join(scratch, 'game'), staged: join(scratch, 'assets'), npmCache: join(scratch, 'npm-cache') },
    ...{ core: join(home, 'core'), store: join(home, 'store') },
  };
  for (const folder of [at.work, at.staged, at.npmCache, at.store, join(scratch, 'profile'), join(root, 'mnt')])
    mkdirSync(folder, { recursive: true });
  for (const folder of ['packages', 'services/commit', 'node_modules', 'assets-local']) {
    mkdirSync(join(at.core, folder), { recursive: true });
    writeFileSync(join(at.core, folder, 'file'), 'x');
  }
  for (let entry = 0; entry < entries; entry += 1) writeFileSync(join(home, `entry-${entry}`), 'x');
  const secrets = [join(home, '.netrc'), join(root, 'mnt/key'), join(home, '.local/state/ogm/publish/other')];
  for (const file of [...secrets, join(at.staged, 'original'), join(at.store, 'package')]) writeFileSync(file, 'x');
  const profile = join(scratch, 'profile');
  const tools = toolPaths(process.env.PATH ?? '', home);
  writeClosedSandbox(profile, { ...at, tools });
  return { ...at, root, home, scratch, secrets, profile };
}

/** Runs a script in the real sandbox the way `gm publish` does; nothing where this machine has no such sandbox. */
async function inSandbox(at: ReturnType<typeof job>, profile: string, script: string) {
  const network = profile === 'gametest' ? [] : ['--sandbox-state-disable-network'];
  const codex = ['codex', 'sandbox', '-P', profile, ...network, '-C', at.work, '--'];
  const [command, ...args] = closedCommand(
    [...codex, 'sh', '-c', `(${script}) > ${at.work}/out 2>&1`],
    profile === 'gametest',
    at.scratch,
    LIMITS,
  );
  const env = publishSandboxEnv({ ...process.env, HOME: at.home }, at.profile);
  const child = spawn(command!, args, { cwd: at.work, env, stdio: 'ignore' });
  await new Promise((resolve) => child.once('close', resolve));
  return existsSync(join(at.work, 'out')) ? readFileSync(join(at.work, 'out'), 'utf8') : undefined;
}

it('names every path that code from outside may read, and nothing else', () => {
  const at = job();
  symlinkSync(at.root, join(at.home, 'link'));
  writeClosedSandbox(at.profile, { ...at, tools: ['/tools/node'] });
  const config = readFileSync(join(at.profile, 'config.toml'), 'utf8');
  const allowed = (profile: string) =>
    Object.fromEntries(
      config
        .split(`[permissions.${profile}.filesystem]\n`)[1]!
        .split('\n[')[0]!
        .split('\n')
        .filter(Boolean)
        .map((line) => line.split(' = ').map((part) => JSON.parse(part)) as [string, string]),
    );
  const all = { ':minimal': 'read', '/tools/node': 'read', [at.store]: 'read', [at.work]: 'write' };
  expect(Object.fromEntries(PROFILES.map((profile) => [profile, allowed(profile)]))).toEqual({
    gameassets: {
      ...all,
      ...{ [join(at.core, 'packages')]: 'read', [join(at.core, 'services/commit')]: 'read' },
      ...{ [join(at.core, 'node_modules')]: 'read', [at.staged]: 'read' },
    },
    gameinstall: { ...all, [at.store]: 'write' },
    npminstall: { ...all, [at.npmCache]: 'write' },
    gamebuilder: { ...all, [at.npmCache]: 'write' },
    gametest: { ...all, [at.npmCache]: 'write' },
  });
});

it('finds the tools of a host without the home or another folder around them', () => {
  const home = tempDir('gm-tools-');
  const packages = join(home, 'tools/lib/node_modules');
  for (const folder of [join(packages, '@openai/codex/bin'), join(home, 'bin'), join(home, '.cache/ms-playwright')])
    mkdirSync(folder, { recursive: true });
  writeFileSync(join(packages, '@openai/codex/bin/codex.js'), '');
  symlinkSync(join(packages, '@openai/codex/bin/codex.js'), join(home, 'bin/codex'));
  writeFileSync(join(home, 'pnpm'), '');
  const found = toolPaths([join(home, 'bin'), home, join(home, 'missing')].join(':'), home);
  expect(found).toEqual(
    expect.arrayContaining([join(home, 'bin'), packages, join(home, 'pnpm'), join(home, '.cache/ms-playwright')]),
  );
  expect(found).not.toContain(home);
});

it('takes the same short command whatever lies in the home', () => {
  const at = job(3_000);
  const config = readFileSync(join(at.profile, 'config.toml'), 'utf8');
  expect(config).not.toContain('entry-');
  expect(config.length).toBeLessThan(10_000);
});

it.each(PROFILES)('lets %s read no file outside its paths in the real sandbox', async (profile) => {
  const at = job(3_000);
  if ((await inSandbox(at, profile, 'echo ok')) !== 'ok\n') return expect(noSandbox(at)).toBe(true);
  const closed = [...at.secrets, join(at.core, 'assets-local/file'), join(at.profile, 'config.toml')];
  const studio = [join(at.core, 'packages/file'), join(at.staged, 'original')];
  const read = async (files: string[]) =>
    inSandbox(at, profile, `for f in ${files.join(' ')}; do cat "$f" 2>/dev/null; done; node -p 1+1`);
  expect(await read(closed)).toBe('2\n');
  expect(await read(studio)).toBe(profile === 'gameassets' ? 'xx2\n' : '2\n');
  expect(await read([join(at.store, 'package')])).toBe('x2\n');
});

it('lets the tests of a game serve something and reach no socket of the host', async () => {
  const at = job();
  /* One with a file and one without. */
  const sockets = [join(at.root, 'mnt/s'), `\0gm-closed-${process.pid}`];
  let reached = 0;
  for (const path of sockets) {
    const server = createServer((socket) => {
      reached += 1;
      socket.on('error', () => undefined).end();
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    onTestFinished(() => void server.close());
  }
  writeFileSync(
    join(at.work, 'try.cjs'),
    `const net = require('node:net');
     const to = (path) => new Promise((done) => net.connect(path).on('connect', () => done('reached')).on('error', () => done('refused')));
     const own = net.createServer((one) => one.end()).listen(0, '127.0.0.1', async () => {
       console.log(await to(own.address().port), ...(await Promise.all(${JSON.stringify(sockets)}.map(to))));
       process.exit();
     });`,
  );
  if ((await inSandbox(at, 'gametest', 'echo ok')) !== 'ok\n') return expect(noSandbox(at)).toBe(true);
  expect(await inSandbox(at, 'gametest', 'node try.cjs')).toBe('reached refused refused\n');
  expect(reached).toBe(0);
});

/** A machine without Codex, `ip` or user namespaces cannot run any of it; elsewhere a silent sandbox is a failure. */
function noSandbox(at: ReturnType<typeof job>): boolean {
  const works = (command: string, ...args: string[]) =>
    spawnSync(command, args, { env: { ...process.env, CODEX_HOME: at.profile }, timeout: 30_000 }).status === 0;
  return (
    !works('codex', 'sandbox', '-P', 'gamebuilder', '-C', at.work, '--', 'true') ||
    !works('unshare', '--map-current-user', '--keep-caps', '-n', 'ip', 'link', 'set', 'lo', 'up')
  );
}

const step = (folder: string, script: string, limits: typeof LIMITS) => {
  const [command, ...args] = closedCommand(['sh', '-c', script], false, folder, limits);
  const started = Date.now();
  const { status } = spawnSync(command!, args, { cwd: folder, timeout: 60_000 });
  return { status, took: Date.now() - started };
};

it('ends a build that takes too much of the disk, and says so', () => {
  const folder = tempDir('gm-limits-');
  const big = 'head -c 3000000 /dev/zero > big; sleep 50';
  const { status, took } = step(folder, big, { ...LIMITS, maxBytes: 1_000_000 });
  expect(status).toBe(1);
  expect(took).toBeLessThan(30_000);
  const outside = new OutsideWork('preview', async () => undefined);
  expect(() => assertInLimits(folder, outside)).toThrow('the build takes more than');
  expect(outside.check).toBe('build size');
  /* One that ends before it is looked at is refused as well. */
  expect(step(folder, 'true', { ...LIMITS, maxBytes: 1_000_000 }).status).toBe(1);
  rmSync(join(folder, 'big'));
  expect(step(folder, 'exit 3', LIMITS).status).toBe(3);
  expect(() => assertInLimits(folder)).not.toThrow();
});

it('starts nothing when the disk is nearly full', () => {
  const folder = tempDir('gm-limits-');
  expect(step(folder, 'touch started', { ...LIMITS, minFreeBytes: Number.MAX_SAFE_INTEGER }).status).toBe(1);
  expect(existsSync(join(folder, 'started'))).toBe(false);
  expect(() => assertInLimits(folder)).toThrow("of the studio's disk is free");
});
