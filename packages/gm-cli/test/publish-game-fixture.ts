import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function operatorGame(path: string, visibility: 'listed' | 'private', checkout: string, publishedSha: string) {
  return {
    game: { id: 'g_blobs', slug: 'blobs', title: 'Blobs', repo: { owner: 'O', name: 'Games', path } },
    visibility,
    daemon: { port: 4011, checkoutPath: checkout, unit: 'ogm-aiur@blobs.service', status: 'running' },
    branch: { id: 'b_main', name: 'main', latestBuildId: null },
    build: null,
    publishedBuild: { releaseId: 'rel_fixture', gitSha: publishedSha, gitTag: 'blobs/v1.0.0' },
  };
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
      `printf '{"id":"blobs","sdk":"1.0.0","uiLibrary":"ui-library/index.html"}\\n' > dist/manifest.json`,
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
  writeFileSync(join(game, 'manifest.json'), '{"id":"blobs","sdk":"1.0.0","uiLibrary":"ui-library/stale.html"}\n');
  writeFileSync(join(game, 'design', 'design.json'), '{"schemaVersion":1,"globals":{},"entities":{}}\n');
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\ndist/\n');
}
