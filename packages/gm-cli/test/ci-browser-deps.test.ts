import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../.github/scripts/browser-deps.sh', import.meta.url));
// eslint-disable-next-line no-restricted-properties -- the script finds the system's own tools here
const systemPath = process.env.PATH;
const AZURE = 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n';
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ogm-browser-deps-'));
  for (const dir of ['bin', 'apt/sources.list.d', 'package/node_modules/.bin'])
    mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, 'apt/apt-mirrors.txt'), AZURE);
  command('bin/sudo', 'exec "$@"');
  command('bin/dpkg', `echo "dpkg $*" >> "${root}/log"`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function command(path: string, body: string) {
  writeFileSync(join(root, path), `#!/bin/bash\n${body}\n`);
  chmodSync(join(root, path), 0o755);
}

function run(playwright: string) {
  command('package/node_modules/.bin/playwright', `echo "$*" >> "${root}/log"\n${playwright}`);
  const { status } = spawnSync('bash', [script, join(root, 'package'), 'webkit'], {
    env: { PATH: `${join(root, 'bin')}:${systemPath}`, OGM_APT_DIR: join(root, 'apt'), OGM_DEPS_SECONDS: '1' },
  });
  return { status, log: readFileSync(join(root, 'log'), 'utf8').trim().split('\n') };
}
const mirrors = () => readFileSync(join(root, 'apt/apt-mirrors.txt'), 'utf8');

it('installs from the near mirror when it answers in time', () => {
  expect(run('')).toEqual({ status: 0, log: ['install-deps webkit', 'install webkit'] });
  expect(mirrors()).toBe(AZURE);
});

it('continues on the main Ubuntu mirror when the near one is too slow', () => {
  const slow = `grep -q azure "${root}/apt/apt-mirrors.txt" && sleep 20; exit 0`;
  expect(run(slow)).toEqual({
    status: 0,
    log: ['install-deps webkit', 'dpkg --configure -a', 'install-deps webkit', 'install webkit'],
  });
  expect(mirrors()).toBe('http://archive.ubuntu.com/ubuntu/\tpriority:1\n');
});

it('fails when the packages do not install from either mirror', () => {
  const { status, log } = run('exit 1');
  expect(status).not.toBe(0);
  expect(log).not.toContain('install webkit');
});
