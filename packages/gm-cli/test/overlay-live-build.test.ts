import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { emptyLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const BUILD = [
  '#!/bin/sh',
  'set -eu',
  'test "${PWD##*/}" = ogm',
  'test -z "${GITHUB_TOKEN:-}"',
  'case "$1 $2" in "run build") ;; *) exit 0 ;; esac',
  'mkdir -p "$OGM_BUILD_OUTPUT_DIR/design"',
  'cp source "$OGM_BUILD_OUTPUT_DIR/index.html"',
  `printf '{"schemaVersion":1,"globals":{},"entities":{}}' > "$OGM_BUILD_OUTPUT_DIR/design/design.json"`,
].join('\n');

function fork() {
  const root = realpathSync(tempDir('overlay-live-'));
  const ogm = join(root, 'ogm');
  const bin = tempDir('overlay-live-bin-');
  const sandboxed = join(bin, 'sandboxed');
  mkdirSync(join(root, 'game'), { recursive: true });
  mkdirSync(ogm);
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(join(root, 'package.json'), '{"scripts":{"build":"exit 9"}}');
  writeFileSync(join(ogm, 'package.json'), '{"scripts":{"build":"vite build"}}');
  writeFileSync(join(ogm, 'gm.manifest.json'), '{}');
  writeFileSync(join(ogm, 'source'), 'first');
  writeFileSync(
    join(bin, 'codex'),
    `#!/bin/sh\necho ran >> '${sandboxed}'\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(join(bin, 'pnpm'), BUILD, { mode: 0o755 });
  const env = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: tempDir(),
    OGM_ASSETS_ROOT: emptyLibrary(),
    GITHUB_TOKEN: 'fixture',
  };
  return { root, ogm, bin, sandboxed, env };
}

it.each(['.', 'ogm', 'game'])(
  'builds the overlay in the fork sandbox and serves it from the fork root, from %s',
  async (place) => {
    const { root, ogm, sandboxed, env } = fork();
    const result = await gm(['live-build'], { cwd: join(root, place), env });
    expect(result.err).toEqual([]);
    expect(result.code).toBe(0);
    expect(readFileSync(sandboxed, 'utf8')).toContain('ran');
    const live = join(root, '.gm/live');
    expect(realpathSync(live)).toBe(live);
    expect(readFileSync(join(live, 'current/index.html'), 'utf8')).toBe('first');
    expect(existsSync(join(ogm, '.gm/live'))).toBe(false);
    expect(readdirSync(join(ogm, '.gm/tmp'))).toEqual([]);
  },
  60_000,
);

it('keeps the last overlay build and leaves no staged files when the next one fails', async () => {
  const { root, ogm, bin, env } = fork();
  expect((await gm(['live-build'], { cwd: root, env })).code).toBe(0);
  writeFileSync(join(ogm, 'source'), 'second');
  writeFileSync(join(bin, 'pnpm'), `${BUILD}\nexit 1\n`, { mode: 0o755 });
  const failed = await gm(['live-build'], { cwd: root, env });
  expect(failed.code).not.toBe(0);
  expect(readFileSync(join(root, '.gm/live/current/index.html'), 'utf8')).toBe('first');
  expect(readdirSync(join(ogm, '.gm/tmp'))).toEqual([]);
}, 60_000);

it('uses the npm recipe the overlay keeps beside its package', async () => {
  const { root, ogm, bin, env } = fork();
  writeFileSync(join(ogm, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
  writeFileSync(join(ogm, 'package-lock.json'), '{}');
  writeFileSync(join(bin, 'npm'), BUILD, { mode: 0o755 });
  writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 9\n', { mode: 0o755 });
  const result = await gm(['live-build'], { cwd: root, env });
  expect(result.err).toEqual([]);
  expect(readFileSync(join(root, '.gm/live/current/index.html'), 'utf8')).toBe('first');
}, 60_000);
