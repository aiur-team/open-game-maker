import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { buildLiveSnapshot } from '../src/live-build.js';

const root = mkdtempSync(join(tmpdir(), 'gm-live-build-'));
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('keeps the last completed build available when the next build fails', async () => {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const pnpm = join(bin, 'pnpm');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
  const successfulBuild =
    '#!/bin/sh\nmkdir -p "$4/design"\ncp source "$4/index.html"\nprintf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > "$4/design/design.json"\n';
  writeFileSync(pnpm, successfulBuild);
  chmodSync(pnpm, 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` };
  writeFileSync(join(root, 'source'), 'first');
  await buildLiveSnapshot(root, env);
  const current = join(root, '.gm/live/current/index.html');
  const firstVersion = join(root, '.gm/live', readlinkSync(join(root, '.gm/live/current')));
  expect(readFileSync(current, 'utf8')).toBe('first');
  writeFileSync(join(root, 'source'), 'second');
  writeFileSync(pnpm, '#!/bin/sh\nmkdir -p "$4"\necho partial > "$4/index.html"\nexit 1\n');
  await expect(buildLiveSnapshot(root, env)).rejects.toThrow('build failed');
  expect(readFileSync(current, 'utf8')).toBe('first');
  writeFileSync(pnpm, '#!/bin/sh\nmkdir -p "$4"\ncp source "$4/index.html"\n');
  await expect(buildLiveSnapshot(root, env)).rejects.toThrow('missing or invalid design');
  expect(readFileSync(current, 'utf8')).toBe('first');
  writeFileSync(pnpm, successfulBuild);
  await buildLiveSnapshot(root, env);
  expect(readFileSync(current, 'utf8')).toBe('second');
  expect(existsSync(firstVersion)).toBe(true);
  writeFileSync(pnpm, '#!/bin/sh\nmkdir -p "$4"\ncp source "$4/index.html"\nln -s /etc/passwd "$4/link"\n');
  await expect(buildLiveSnapshot(root, env)).rejects.toThrow('symbolic links');
  expect(readFileSync(current, 'utf8')).toBe('second');
  writeFileSync(pnpm, '#!/bin/sh\nmkdir -p "$4"\necho \'<script src="/assets/game.js">\' > "$4/index.html"\n');
  await expect(buildLiveSnapshot(root, env)).rejects.toThrow('origin root');
  expect(readFileSync(current, 'utf8')).toBe('second');
  const expired = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(firstVersion, expired, expired);
  writeFileSync(pnpm, successfulBuild);
  await buildLiveSnapshot(root, env);
  expect(existsSync(firstVersion)).toBe(false);
});

it('builds an npm fork into its requested live generation without Vite arguments', async () => {
  mkdirSync(root, { recursive: true });
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  mkdirSync(bin);
  mkdirSync(game);
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'node build.cjs' } }));
  writeFileSync(
    join(bin, 'npm'),
    '#!/bin/sh\nset -eu\nif [ "$1" = ci ]; then exit 0; fi\ntest "$#" = 2 && test "$1" = run && test "$2" = build\nmkdir -p "$OGM_BUILD_OUTPUT_DIR/design"\nprintf root > "$OGM_BUILD_OUTPUT_DIR/index.html"\nprintf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > "$OGM_BUILD_OUTPUT_DIR/design/design.json"\n',
    { mode: 0o755 },
  );
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  await buildLiveSnapshot(game, { PATH: `${bin}:${process.env.PATH ?? ''}` }, { packageManager: 'npm' });
  expect(readFileSync(join(game, '.gm/live/current/index.html'), 'utf8')).toBe('root');
  mkdirSync(join(game, 'other-output'));
  writeFileSync(
    join(bin, 'npm'),
    '#!/bin/sh\nif [ "$1" = ci ]; then exit 0; fi\nrmdir "$OGM_BUILD_OUTPUT_DIR"\nln -s "$PWD/other-output" "$OGM_BUILD_OUTPUT_DIR"\n',
    { mode: 0o755 },
  );
  await expect(
    buildLiveSnapshot(game, { PATH: `${bin}:${process.env.PATH ?? ''}` }, { packageManager: 'npm' }),
  ).rejects.toThrow('real directory inside its workspace');
  expect(readFileSync(join(game, '.gm/live/current/index.html'), 'utf8')).toBe('root');
});

it('runs a standalone pnpm live build through the sandbox without host credentials', async () => {
  mkdirSync(root, { recursive: true });
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  mkdirSync(bin);
  mkdirSync(game);
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
  const marker = join(root, 'sandbox-ran');
  writeFileSync(
    join(bin, 'flock'),
    '#!/bin/sh\ncase "$3" in /*) ;; *) exit 1 ;; esac\ncase "$7" in /*) ;; *) exit 1 ;; esac\nexec /usr/bin/flock "$@"\n',
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'codex'),
    `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'pnpm'),
    '#!/bin/sh\nset -eu\ntest -z "${GITHUB_TOKEN+x}"\nwhile [ "$1" != --outDir ]; do shift; done\nshift\nmkdir -p "$1/design"\nprintf root > "$1/index.html"\nprintf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > "$1/design/design.json"\n',
    { mode: 0o755 },
  );
  await buildLiveSnapshot(game, { PATH: `${bin}:${process.env.PATH ?? ''}`, GITHUB_TOKEN: 'host-secret' }, null, true);
  expect(existsSync(marker)).toBe(true);
  expect(readFileSync(join(game, '.gm/live/current/index.html'), 'utf8')).toBe('root');
});

it('preserves unignored generated assets and refuses to mark a live build ready', async () => {
  mkdirSync(root, { recursive: true });
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  mkdirSync(bin);
  mkdirSync(game);
  execFileSync('git', ['-C', game, 'init', '-q']);
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(bin, 'pnpm'),
    '#!/bin/sh\nset -eu\nmkdir -p public/assets\nprintf overwritten > public/assets/manifest.json\nprintf generated > public/assets/output.txt\nwhile [ "$1" != --outDir ]; do shift; done\nshift\nmkdir -p "$1/design"\nprintf root > "$1/index.html"\nprintf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > "$1/design/design.json"\n',
    { mode: 0o755 },
  );
  mkdirSync(join(game, 'public/assets'), { recursive: true });
  writeFileSync(join(game, 'public/assets/manifest.json'), 'committed source');
  execFileSync('git', ['-C', game, 'add', 'public/assets/manifest.json']);
  execFileSync('git', [
    '-C',
    game,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '-qm',
    'source',
  ]);
  writeFileSync(join(game, 'public/assets/manifest.json'), 'uncommitted source');
  await expect(buildLiveSnapshot(game, { PATH: `${bin}:/usr/bin:/bin` }, null, true)).rejects.toThrow(
    'commit tracked changes',
  );
  expect(readFileSync(join(game, 'public/assets/manifest.json'), 'utf8')).toBe('uncommitted source');
  writeFileSync(join(game, 'public/assets/manifest.json'), 'committed source');
  writeFileSync(join(game, 'public/assets/output.txt'), 'untracked source');
  await expect(buildLiveSnapshot(game, { PATH: `${bin}:/usr/bin:/bin` }, null, true)).rejects.toThrow(
    'commit source files or ignore/remove generated output',
  );
  expect(readFileSync(join(game, 'public/assets/output.txt'), 'utf8')).toBe('untracked source');
  rmSync(join(game, 'public/assets/output.txt'));
  const historyRoot = join(root, 'history');
  mkdirSync(historyRoot, { mode: 0o700 });
  await expect(
    buildLiveSnapshot(game, { PATH: `${bin}:/usr/bin:/bin`, OGM_FORK_ASSET_HISTORY_DIR: historyRoot }, null, true),
  ).rejects.toThrow('could not restore previous generated assets');
  expect(readFileSync(join(game, 'public/assets/output.txt'), 'utf8')).toBe('generated');
  expect(readFileSync(join(game, 'public/assets/manifest.json'), 'utf8')).toBe('overwritten');
  const scratch = readdirSync(historyRoot).find((name) => name.startsWith('fork-build-'))!;
  expect(readFileSync(join(historyRoot, scratch, 'previous-tracked/public/assets/manifest.json'), 'utf8')).toBe(
    'committed source',
  );
  expect(existsSync(join(game, '.gm/live/current'))).toBe(false);
});

it('runs the lighter build:live script for a live generation when the game declares one', async () => {
  mkdirSync(root, { recursive: true });
  const bin = join(root, 'bin');
  mkdirSync(bin);
  /* The fake pnpm only builds when asked for build:live, so a fallback to the full build fails the test. */
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { build: 'tsc --noEmit && vite build', 'build:live': 'vite build' } }),
  );
  writeFileSync(
    join(bin, 'pnpm'),
    '#!/bin/sh\nset -eu\ntest "$2" = build:live\nmkdir -p "$4/design"\nprintf live > "$4/index.html"\nprintf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > "$4/design/design.json"\n',
    { mode: 0o755 },
  );
  await buildLiveSnapshot(root, { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` });
  expect(readFileSync(join(root, '.gm/live/current/index.html'), 'utf8')).toBe('live');
});
