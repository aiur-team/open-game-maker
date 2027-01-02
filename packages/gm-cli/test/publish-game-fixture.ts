import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type ListedGame = { repoVisibility: 'public' | 'private'; instanceAudience?: 'public' | 'private' };

export function operatorGame(path: string, checkout: string, publishedSha: string, listedGame?: ListedGame) {
  return {
    game: {
      id: 'g_blobs',
      slug: 'blobs',
      title: 'Blobs',
      repoVisibility: listedGame?.repoVisibility ?? 'public',
      repo: { owner: 'O', name: 'Games', path },
    },
    visibility: listedGame ? 'listed' : 'private',
    requireGameGrants: listedGame ? true : undefined,
    instanceAudience: listedGame?.instanceAudience,
    daemon: { port: 4011, checkoutPath: checkout, unit: 'ogm-aiur@blobs.service', status: 'running' },
    branch: { id: 'b_main', name: 'main', latestBuildId: null },
    build: null,
    publishedBuild: { releaseId: 'rel_fixture', gitSha: publishedSha, gitTag: 'blobs/v1.0.0' },
  };
}

/** The game's manifest. It says how the game starts and is played, or every publish would name what is missing. */
export const builtManifest = {
  id: 'blobs',
  sdk: '1.0.0',
  uiLibrary: 'ui-library/index.html',
  playArea: { directToPlay: true },
  inputs: { actions: { move: 'stick' }, controls: { gameplay: { layout: 'stick', stick: 'move', buttons: [] } } },
  controlBindings: { KeyA: 'move.left', KeyD: 'move.right' },
};

export const restrictedAsset = 't3:blobs/fixture-audio';

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' }).trim();
}

export function writePublishRightsFixtures(repo: string, blobRoot: string) {
  const bytes = 'synthetic private audio';
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const blobs = join(blobRoot, 'blobs', 'sha256');
  mkdirSync(blobs, { recursive: true });
  writeFileSync(join(blobs, sha256), bytes);

  const game = join(repo, 'games', 'blobs');
  const lockPath = join(game, 'assets.lock.json');
  const hostMedia = join(game, 'host-media');
  const entry = {
    id: restrictedAsset,
    sha256,
    path: 'audio/fixture.ogg',
    source: 'blob',
    license: 'LicenseRef-made-by-agent',
    rights: { uses: ['in-game'], audience: 'private', redistribution: 'none', attribution: null },
    credit: {
      pack: 'blobs:fixture',
      title: 'Publish rights fixture',
      licenseSource: 'Synthetic test data',
      attribution: 'none required',
      source: { label: 'test fixture' },
    },
    added: '2026-12-06',
  };
  const lock = { version: 1, family: 'any', pov: 'side', audience: 'private' };
  const commit = (message: string) => {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', message);
    return git(repo, 'rev-parse', 'HEAD');
  };

  git(repo, 'switch', '-qc', 'publish-rights', 'main');
  writeFileSync(lockPath, JSON.stringify({ ...lock, assets: [entry] }));
  const privateLock = commit('private asset lock');
  const publicAsset = { ...entry, rights: { ...entry.rights, audience: 'public' } };
  writeFileSync(lockPath, JSON.stringify({ ...lock, assets: [publicAsset] }));
  const publicEntry = commit('public asset entry');
  writeFileSync(lockPath, JSON.stringify({ ...lock, audience: 'public', assets: [entry] }));
  const publicLock = commit('public asset lock');
  writeFileSync(lockPath, JSON.stringify({ ...lock, assets: [] }));
  mkdirSync(hostMedia);
  const hostLock = join(hostMedia, 'assets.lock.json');
  writeFileSync(hostLock, JSON.stringify({ assets: [entry] }));
  writeFileSync(join(game, 'loading-assets.json'), JSON.stringify({ assets: [entry] }));
  const privateHost = commit('private host media');
  writeFileSync(lockPath, JSON.stringify({ ...lock, audience: 'public', assets: [] }));
  const publicGameWithPrivateHost = commit('private host media in a public game');
  writeFileSync(lockPath, JSON.stringify({ ...lock, assets: [] }));
  writeFileSync(hostLock, JSON.stringify({ audience: 'public', assets: [entry] }));
  const publicHost = commit('public host media');
  return { privateLock, publicEntry, publicLock, privateHost, publicGameWithPrivateHost, publicHost };
}

/* A game folder whose build script records the flags and the environment it ran with, and writes a publishable dist/. */
export function writeGame(repo: string, marker: string): void {
  const game = join(repo, 'games', 'blobs');
  mkdirSync(join(game, 'design'), { recursive: true });
  writeFileSync(
    join(game, 'build.sh'),
    [
      'set -eu',
      'if [[ -n ${ASSET_CACHE_SENTINEL:-} ]]; then test ! -e .gm/cache/assets/sentinel; fi',
      'printf "%s\\n" "$*" > "$BUILD_ARGS_LOG"',
      /* What the asset cache held when the build began, then a new entry and a symlink a build could leave in it. */
      'ls -A "$GM_ASSET_CACHE_DIR" > "$BUILD_ARGS_LOG.cache"',
      'mkdir -p "$GM_ASSET_CACHE_DIR/entry" && printf built > "$GM_ASSET_CACHE_DIR/entry/result.json"',
      'ln -sf /etc/hostname "$GM_ASSET_CACHE_DIR/link"',
      'printf "token=%s github=%s mode=%s assets=%s\\n" "${OGM_INTERNAL_TOKEN:-}" "${GITHUB_TOKEN:-}" "$NODE_ENV" "${OGM_ASSETS_ROOT:-}" > "$BUILD_ENV_LOG"',
      'mkdir -p dist/design dist/assets dist/ui-library',
      `printf '<!doctype html><script type="module" src="./assets/main.js"></script><!-- ${marker} -->\\n' > dist/index.html`,
      'printf "console.log(1)\\n" > dist/assets/main.js',
      `printf '${JSON.stringify(builtManifest)}\\n' > dist/manifest.json`,
      `printf '<!doctype html><title>Game UI gallery</title>\\n' > dist/ui-library/index.html`,
      `printf '{"schemaVersion":1,"globals":{},"entities":{}}\\n' > dist/design/design.json`,
      `printf '{"version":1,"packs":[]}\\n' > dist/credits.json`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(game, 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"test -f dist/index.html"}}\n',
  );
  writeFileSync(join(game, 'gm.manifest.json'), '{"id":"blobs","capabilities":[]}\n');
  const own = { ...builtManifest, uiLibrary: 'ui-library/stale.html' };
  writeFileSync(join(game, 'manifest.json'), `${JSON.stringify(own)}\n`);
  writeFileSync(join(game, 'design', 'design.json'), '{"schemaVersion":1,"globals":{},"entities":{}}\n');
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\ndist/\n');
}

/**
 * A play check that notes what the publish folder holds when it starts. A release helper ends a long play check, and gm
 * with it, so a publish must have deleted its files by then (#4760: 46 GB stayed behind in two days).
 */
export function listingPlayCheck(home: string) {
  const check = join(home, 'play-check');
  writeFileSync(check, `#!/bin/sh\nls -A "${home}/.local/state/ogm/publish" > "${check}.seen"\n`, { mode: 0o755 });
  return { OGM_QA_GAME_PLAY: check };
}
export const leftForPlayCheck = (home: string) => readFileSync(join(home, 'play-check.seen'), 'utf8');
