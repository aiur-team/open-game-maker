import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';
import { createLibraryInventory } from '@ogm/asset-cards';

import { checkCommittedSource } from '../src/publish-committed-source.js';
import { publishCaptureGuard, publishSourceIntegrityProblem } from '../src/publish-overlay.js';
import { writeHostGrants } from '../../../scripts/test/host-grant-file.js';
import { gm, tempDir } from './helpers.js';
import { git, operatorGame } from './publish-game-fixture.js';

function fixture() {
  const checkout = tempDir('publish-overlay-');
  const overlay = join(checkout, 'ogm');
  mkdirSync(join(overlay, 'src'), { recursive: true });
  mkdirSync(join(checkout, 'game'));
  writeFileSync(join(overlay, 'gm.manifest.json'), '{}');
  writeFileSync(join(overlay, 'package.json'), JSON.stringify({ scripts: { build: 'build', test: 'test' } }));
  writeFileSync(join(overlay, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n');
  writeFileSync(
    join(overlay, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [] }),
  );
  writeFileSync(join(overlay, 'src/main.ts'), 'export {};\n');
  writeFileSync(join(checkout, 'game/data.txt'), 'upstream bytes');
  git(checkout, 'init', '-q');
  const commit = () => {
    git(checkout, 'add', '-A');
    git(checkout, 'commit', '-qm', 'fixture');
    return git(checkout, 'rev-parse', 'HEAD');
  };
  const check = (sha: string, assetsRoot: string | null = null) =>
    checkCommittedSource({
      checkout,
      commit: sha,
      gamePath: '',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      listed: false,
      instanceAudience: 'private',
      visibility: 'private',
      assetsRoot,
      blobRoot: null,
    });
  return { checkout, overlay, commit, check };
}

it('checks package and assets in a committed overlay regardless of the current working tree', async () => {
  const f = fixture();
  writeFileSync(join(f.checkout, 'package.json'), '{"scripts":{}}');
  const sha = f.commit();
  rmSync(join(f.overlay, 'gm.manifest.json'));
  expect(await f.check(sha)).toBeUndefined();
  writeFileSync(join(f.overlay, 'gm.manifest.json'), '{}');
  writeFileSync(join(f.overlay, 'src/main.ts'), 'export const id = "t3:fixture/missing";\n');
  const withMissing = f.commit();
  expect(await f.check(withMissing)).toMatchObject({
    name: 'asset references',
    detail: expect.stringContaining('t3:fixture/missing'),
  });
});

it('refuses a root and overlay layout marked simultaneously in the committed tree', async () => {
  const f = fixture();
  writeFileSync(join(f.checkout, 'gm.manifest.json'), '{}');
  expect(await f.check(f.commit())).toMatchObject({ code: 'path', detail: expect.stringContaining('ambiguous') });
});

it('refuses an overlay manifest symlink in the committed tree', async () => {
  const f = fixture();
  rmSync(join(f.overlay, 'gm.manifest.json'));
  symlinkSync('package.json', join(f.overlay, 'gm.manifest.json'));
  expect(await f.check(f.commit())).toMatchObject({
    code: 'path',
    detail: expect.stringContaining('ogm/gm.manifest.json'),
  });
});

it('refuses an ogm gitlink before treating the root as a legacy layout', async () => {
  const f = fixture();
  const initial = f.commit();
  git(f.checkout, 'rm', '-r', 'ogm');
  git(f.checkout, 'update-index', '--add', '--cacheinfo', `160000,${initial},ogm`);
  git(f.checkout, 'commit', '-qm', 'linked overlay');
  expect(await f.check(git(f.checkout, 'rev-parse', 'HEAD'))).toMatchObject({
    code: 'path',
    detail: expect.stringContaining('ogm must be a real directory'),
  });
});

it('checks vendored assets from the repository root against the overlay lock', async () => {
  const f = fixture();
  const library = tempDir('publish-overlay-library-');
  writeFileSync(join(library, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  writeFileSync(join(f.overlay, 'assets.inventory.json'), await createLibraryInventory(library, []));
  writeFileSync(
    join(f.overlay, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:blobs/upstream/data',
          path: 'game/data.txt',
          source: 'vendored',
          sha256: createHash('sha256').update('upstream bytes').digest('hex'),
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'CC0-1.0',
            attribution: 'none',
            source: { label: 'upstream' },
          },
          added: '2026-12-21',
        },
      ],
    }),
  );
  const sha = f.commit();
  expect(await f.check(sha, library)).toBeUndefined();
  writeFileSync(join(f.checkout, 'game/data.txt'), 'unreviewed upstream change');
  expect(await f.check(f.commit(), library)).toMatchObject({
    code: 'rights',
    detail: expect.stringContaining('sha256 does not match'),
  });
});

function sourceProblem(checkout: string, sha: string, overlay: '' | 'ogm') {
  return publishSourceIntegrityProblem(
    (args) => {
      const result = spawnSync('git', ['-C', checkout, ...args], { encoding: 'utf8' });
      return { ok: result.status === 0, out: result.stdout ?? '' };
    },
    sha,
    '.cache',
    true,
    overlay,
  );
}

it('allows the staged output of a root game and still refuses other ignored files', () => {
  const game = tempDir('publish-root-');
  git(game, 'init', '-q');
  writeFileSync(join(game, '.gitignore'), 'generated/\nlocal.txt\n');
  git(game, 'add', '-A');
  git(game, 'commit', '-qm', 'fixture');
  const sha = git(game, 'rev-parse', 'HEAD');
  mkdirSync(join(game, 'generated'));
  writeFileSync(join(game, 'generated/engine.js'), 'staged');
  expect(sourceProblem(game, sha, '')).toBeUndefined();
  writeFileSync(join(game, 'local.txt'), 'unexpected ignored input');
  expect(sourceProblem(game, sha, '')).toContain('left ignored files outside');
});

it('allows only the overlay output paths while checking the entire fork for source changes', () => {
  const f = fixture();
  writeFileSync(join(f.overlay, '.gitignore'), 'generated/\n');
  writeFileSync(join(f.checkout, '.gitignore'), 'game/local.txt\n');
  const sha = f.commit();
  const check = () => sourceProblem(f.checkout, sha, 'ogm');
  mkdirSync(join(f.overlay, 'generated'));
  writeFileSync(join(f.overlay, 'generated/data.txt'), 'output');
  expect(check()).toBeUndefined();
  writeFileSync(join(f.checkout, 'game/data.txt'), 'changed source');
  expect(check()).toContain('changed the source commit or tracked files');
  writeFileSync(join(f.checkout, 'game/data.txt'), 'upstream bytes');
  writeFileSync(join(f.checkout, 'game/local.txt'), 'unexpected ignored input');
  expect(check()).toContain('left ignored files outside');
});

function fakeOverlayTools(replaceDirectory = false) {
  const bin = tempDir('publish-overlay-tools-');
  writeFileSync(
    join(bin, 'codex'),
    '#!/bin/bash\nwhile [[ "$1" != -- ]]; do shift; done\nshift\n[[ "$1" == unshare ]] && shift 2\nexec "$@"\n',
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/bin/bash',
      'set -eu',
      'if [[ "$*" == "store path" ]]; then printf "%s\\n" "$HOME/store"; exit 0; fi',
      'test "${PWD##*/}" = ogm',
      ...(replaceDirectory
        ? ['if [[ $1 == install ]]; then mv "$PWD" "$PWD.old"; ln -s "$BUILD_ARGS_LOG" "$PWD"; exit 0; fi']
        : []),
      'if [[ $1 == install ]]; then [[ "$*" == *--ignore-workspace* ]]; mkdir node_modules; touch node_modules/installed; exit 0; fi',
      '[[ $1 == run ]] && shift',
      'exec sh -c "$(node -p \'require(\"./package.json\").scripts[process.argv[1]]\' "$1")"',
    ].join('\n'),
    { mode: 0o755 },
  );
  return bin;
}

it('refuses a substituted output capture directory before host reads', () => {
  const cwd = tempDir('publish-overlay-capture-');
  const capture = join(cwd, 'capture');
  const outside = tempDir('publish-overlay-external-capture-');
  mkdirSync(capture);
  const verify = publishCaptureGuard(cwd, capture);
  rmSync(capture, { recursive: true });
  symlinkSync(outside, capture, 'dir');
  expect(verify).toThrow('replaced the working directory or output capture path');
});

function runOverlayPublish(
  checkout: string,
  sha: string,
  api: string,
  bin: string,
  home: string,
  attackTarget?: string,
  data?: string,
) {
  return gm(['publish', 'blobs', '--checkout', checkout, '--sha', sha, '--api', api], {
    cwd: checkout,
    home,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      OGM_INTERNAL_TOKEN: 'fixture-token-for-overlay-publish',
      ...(attackTarget ? { BUILD_ARGS_LOG: attackTarget } : {}),
      ...(data ? { OGM_DATA_DIR: data } : {}),
    },
  });
}

/** An overlay game ready to publish; `build` adds lines to the end of its build script. */
function publishableOverlay(...build: string[]) {
  const f = fixture();
  writeFileSync(join(f.checkout, 'package.json'), '{"scripts":{"build":"exit 42","test":"exit 42"}}');
  writeFileSync(join(f.checkout, 'pnpm-workspace.yaml'), 'packages: []\n');
  writeFileSync(join(f.overlay, '.gitignore'), 'node_modules/\ndist/\ngenerated/\n');
  writeFileSync(
    join(f.overlay, 'package.json'),
    JSON.stringify({ scripts: { build: 'sh build.sh', test: 'test -f dist/index.html' } }),
  );
  writeFileSync(
    join(f.overlay, 'build.sh'),
    [
      'set -eu',
      'test "$(cat ../game/data.txt)" = "upstream bytes"',
      'test -f node_modules/installed',
      'mkdir -p dist/design generated',
      'cp ../game/data.txt generated/data.txt',
      'printf "<html><title>Overlay build</title></html>" > dist/index.html',
      'printf \'{"id":"blobs"}\' > dist/manifest.json',
      'printf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > dist/design/design.json',
      'printf \'{"version":1,"packs":[]}\' > dist/credits.json',
      ...build,
    ].join('\n'),
  );
  const base = f.commit();
  mkdirSync(join(f.overlay, 'release-notes'));
  writeFileSync(
    join(f.overlay, 'release-notes/1.json'),
    JSON.stringify({ impact: 'patch', text: 'Overlay release note' }),
  );
  return { ...f, base, sha: f.commit() };
}

/** Runs `use` against an operator API that knows one game and keeps what `gm publish` uploads. */
async function withOverlayApi(
  game: object,
  use: (api: string, uploads: { sha: unknown; bytes: Buffer }[]) => Promise<void>,
) {
  const uploads: { sha: unknown; bytes: Buffer }[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.method === 'GET' && request.url === '/internal/operator/games/blobs') {
        response.end(JSON.stringify(game));
      } else if (request.url?.endsWith('/publish-checks')) {
        response.statusCode = 201;
        response.end('{"id":"check"}');
      } else if (request.url?.endsWith('/builds')) {
        uploads.push({ sha: request.headers['x-gm-sha'], bytes: Buffer.concat(chunks) });
        response.statusCode = 201;
        response.end('{"state":"done","buildId":"overlay-build","publishResult":"skipped"}');
      } else {
        response.statusCode = 404;
        response.end('{}');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, uploads);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function uploadedNotes(home: string, bytes: Buffer): unknown {
  const archive = join(home, 'upload.tgz');
  writeFileSync(archive, bytes);
  return JSON.parse(execFileSync('tar', ['-xOf', archive, './.ogm-release-notes.json'], { encoding: 'utf8' }));
}

it('installs, builds and tests from ogm while publishing the root game at its exact SHA', async () => {
  const f = publishableOverlay();
  const { sha } = f;
  const bin = fakeOverlayTools();
  const home = tempDir('publish-overlay-home-');
  await withOverlayApi(operatorGame('', f.checkout, f.base), async (api, uploads) => {
    const result = await runOverlayPublish(f.checkout, sha, api, bin, home);
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.sha).toBe(sha);
    const archive = join(home, 'upload.tgz');
    writeFileSync(archive, uploads[0]!.bytes);
    expect(execFileSync('tar', ['-xOf', archive, './index.html'], { encoding: 'utf8' })).toContain('Overlay build');
    expect(execFileSync('tar', ['-xOf', archive, './assets.lock.json'], { encoding: 'utf8' })).toContain('"assets":[]');
    expect(uploadedNotes(home, uploads[0]!.bytes)).toMatchObject({
      entries: [{ text: 'Overlay release note' }],
      hostFileGrants: false,
    });
    const outside = tempDir('publish-overlay-external-');
    mkdirSync(join(outside, 'dist'));
    const sentinel = join(outside, 'dist/sentinel');
    writeFileSync(sentinel, 'outside worktree');
    const attacked = await runOverlayPublish(f.checkout, sha, api, fakeOverlayTools(true), home, outside);
    expect(attacked.code).toBe(1);
    expect(attacked.err.join('\n')).toContain('replaced the working directory or output capture path');
    expect(readFileSync(sentinel, 'utf8')).toBe('outside worktree');
    expect(uploads).toHaveLength(1);
  });
}, 120_000);

/* #3660: the record that a build may hold granted files is the publisher's alone. */
async function publishGranted(...build: string[]) {
  const f = publishableOverlay(...build);
  git(f.checkout, 'remote', 'add', 'origin', 'https://github.com/o/games.git');
  const home = tempDir('publish-overlay-granted-');
  const registry = new DatabaseSync(join(home, 'ogm.sqlite3'));
  registry.exec('CREATE TABLE game_daemons (checkout_path TEXT NOT NULL)');
  registry.close();
  const file = { path: 'game/data.txt', sha256: 'a'.repeat(64), allow: 'street-address' };
  writeHostGrants(home, { gameId: 'g_blobs', slug: 'blobs', repo: 'o/games' }, [file]);
  const facts = operatorGame('', f.checkout, f.base);
  const game = { ...facts, instanceAudience: 'private', game: { ...facts.game, repoVisibility: 'private' } };
  let outcome: { code: number; err: string; notes: unknown[] } | undefined;
  await withOverlayApi(game, async (api, uploads) => {
    const { code, err } = await runOverlayPublish(
      f.checkout,
      f.sha,
      api,
      fakeOverlayTools(),
      home,
      undefined,
      home,
    ).catch((error: Error) => ({ code: 1, err: [error.message] }));
    outcome = { code, err: err.join('\n'), notes: uploads.map(({ bytes }) => uploadedNotes(home, bytes)) };
  });
  return outcome!;
}

it('records with the build that the host granted it files', async () => {
  const published = await publishGranted();
  expect(published.code, published.err).toBe(0);
  expect(published.notes).toMatchObject([{ hostFileGrants: true }]);
}, 120_000);

it.each([
  ['its build writes its own record', 'printf \'{"hostFileGrants":false}\' > dist/.ogm-release-notes.json', 'EEXIST'],
  [
    'it includes a Mini export',
    'printf \'{"id":"blobs","sdk":"1.0.0","portable":{"targets":["mini"]}}\' > dist/manifest.json',
    'cannot include a Mini export',
  ],
  [
    'the host takes a grant back during the build',
    'mv "$HOME/.config/ogm/blob-grants" "$HOME/taken-back"',
    'host file grants changed while the game was building',
  ],
])(
  'does not upload a game with host file grants when %s',
  async (_name, line, message) => {
    const published = await publishGranted(line);
    expect(published).toMatchObject({ code: 1, err: expect.stringContaining(message), notes: [] });
  },
  120_000,
);
