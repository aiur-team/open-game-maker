import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { buildForkSnapshot } from '../src/fork-build.js';
import { checkPlayArea } from '../src/play-area-check.js';
import type { GmContext } from '../src/command.js';
import { tempDir } from './helpers.js';
import { emptyLibrary } from './assets-fixture.js';

function fixture() {
  const root = tempDir('fork-overlay-');
  const game = join(root, 'ogm');
  const bin = tempDir('fork-overlay-bin-');
  const upstream = join(root, 'game');
  mkdirSync(game);
  mkdirSync(upstream);
  mkdirSync(join(root, '.gm'));
  const bytes = 'pinned asset';
  writeFileSync(join(upstream, 'item.woff2'), bytes);
  writeFileSync(join(game, 'package.json'), '{"scripts":{"build":"build"}}');
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:fixture/font/item',
          path: 'game/item.woff2',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          source: 'vendored',
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'Fixture',
            attribution: 'none',
            source: { label: 'upstream' },
          },
          added: '2026-12-15',
        },
      ],
    }),
  );
  execFileSync('git', ['-C', root, 'init', '-q']);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/bin/sh',
      'set -eu',
      'test "${PWD##*/}" = ogm',
      'test "$(cat ../game/item.woff2)" = "pinned asset"',
      'repo=$(dirname "$PWD")',
      `grep -F "$(printf '"%s" = "write"' "$repo")" "$CODEX_HOME/config.toml"`,
      `grep -F "$(printf '"%s/.gm" = "deny"' "$repo")" "$CODEX_HOME/config.toml"`,
      'mkdir dist',
      'cp ../game/item.woff2 dist/index.html',
    ].join('\n'),
    { mode: 0o755 },
  );
  return {
    root,
    game,
    bin,
    output: join(game, '.gm', 'out'),
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: tempDir(), OGM_ASSETS_ROOT: emptyLibrary() },
  };
}

it('stages fork-relative assets and runs verification from the overlay package in the fork sandbox', async () => {
  const { root, game, env, output } = fixture();
  await buildForkSnapshot(game, env, output, 30_000, 'pnpm', ['run', 'build']);
  expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe('pinned asset');
  expect(readFileSync(join(root, 'game/item.woff2'), 'utf8')).toBe('pinned asset');
}, 60_000);

it('rejects an installer that replaces the overlay before the host clears its build output', async () => {
  const { game, bin, env, output } = fixture();
  const outside = tempDir('fork-overlay-outside-');
  mkdirSync(join(outside, '.gm/out'), { recursive: true });
  const sentinel = join(outside, '.gm/out/sentinel');
  writeFileSync(sentinel, 'outside data');
  writeFileSync(
    join(bin, 'npm'),
    [
      '#!/bin/sh',
      'set -eu',
      'test "$1" = ci || exit 0',
      'mv "$PWD" "$PWD.replaced"',
      'ln -s "$BUILD_ARGS_LOG" "$PWD"',
    ].join('\n'),
    { mode: 0o755 },
  );
  await expect(buildForkSnapshot(game, { ...env, BUILD_ARGS_LOG: outside }, output, 30_000, 'npm')).rejects.toThrow(
    'fork build output must be a real directory inside its workspace',
  );
  expect(readFileSync(sentinel, 'utf8')).toBe('outside data');
}, 60_000);

it('keeps play-area cleanup inside the overlay when an installer substitutes its scratch parent', async () => {
  const { game, bin, env } = fixture();
  const outside = tempDir('fork-overlay-cleanup-');
  writeFileSync(join(game, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
  writeFileSync(join(game, 'package-lock.json'), '{}');
  writeFileSync(
    join(bin, 'npm'),
    [
      '#!/bin/sh',
      'set -eu',
      'test "$1" = ci',
      'build=$(basename "$(dirname "$OGM_BUILD_OUTPUT_DIR")")',
      'mkdir -p "$BUILD_ARGS_LOG/tmp/$build"',
      'printf outside > "$BUILD_ARGS_LOG/tmp/$build/sentinel"',
      'mv "$PWD/.gm" "$PWD/.gm.replaced"',
      'ln -s "$BUILD_ARGS_LOG" "$PWD/.gm"',
    ].join('\n'),
    { mode: 0o755 },
  );
  const ctx = {
    cwd: game,
    env: { ...env, BUILD_ARGS_LOG: outside },
    assetsRoot: env.OGM_ASSETS_ROOT,
    blobRoot: null,
  } as GmContext;
  const result = await checkPlayArea(ctx, game, true);
  expect(result.ok).toBe(false);
  const [build] = readdirSync(join(outside, 'tmp'));
  expect(build).toBeDefined();
  expect(readFileSync(join(outside, 'tmp', build!, 'sentinel'), 'utf8')).toBe('outside');
}, 60_000);

it('protects tracked overlay asset files before starting fork verification', async () => {
  const { root, game, env, output } = fixture();
  mkdirSync(join(game, 'public/a'), { recursive: true });
  writeFileSync(join(game, 'public/a/tracked.png'), 'original');
  execFileSync('git', ['-C', root, 'add', '.']);
  execFileSync('git', [
    '-C',
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '-qm',
    'fixture',
  ]);
  writeFileSync(join(game, 'public/a/tracked.png'), 'changed');
  await expect(buildForkSnapshot(game, env, output, 30_000, 'pnpm', ['run', 'build'])).rejects.toThrow(
    'commit tracked changes in public/a or public/assets before building',
  );
}, 60_000);
