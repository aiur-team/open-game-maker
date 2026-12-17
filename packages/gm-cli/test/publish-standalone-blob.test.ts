import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { preparedLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';
import { operatorGame, writeGame } from './publish-game-fixture.js';

function publishServer(game: string, sha: string, observed: { uploads: number; hash: string }) {
  return createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.method === 'GET' && request.url === '/internal/operator/games/blobs')
        response.end(JSON.stringify(operatorGame('', game, sha)));
      else if (request.method === 'POST' && request.url?.endsWith('/publish-checks')) {
        response.statusCode = 201;
        response.end('{"id":"pc_fixture","result":"passed"}');
      } else if (request.method === 'POST' && request.url?.endsWith('/builds')) {
        observed.uploads++;
        observed.hash = createHash('sha256').update(Buffer.concat(chunks)).digest('hex');
        response.statusCode = 201;
        response.end('{"state":"done","jobId":"j_fixture","buildId":"build_fixture","publishResult":"published"}');
      } else if (request.method === 'POST' && request.url?.endsWith('/prototype-review-check')) response.end('{}');
      else {
        response.statusCode = 404;
        response.end('{}');
      }
    });
  });
}

async function expectOldApiRefused(api: string, game: string, sha: string, home: string) {
  const binding = Buffer.from(
    JSON.stringify({
      gameId: 'g_blobs',
      slug: 'blobs',
      repo: 'o/games',
      repoVisibility: 'public',
      repoPath: '',
      checkout: game,
      daemonPort: 4011,
    }),
  ).toString('base64url');
  const result = await gm(
    ['publish', 'blobs', '--api', api, '--checkout', game, '--sha', sha, '--expected-binding', binding],
    { home },
  );
  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('standalone publish binding');
}

function writeSandboxStubs(bin: string) {
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/usr/bin/env bash\nset -eu\nif [[ "$*" == "store path" ]]; then echo "$HOME/.local/share/pnpm/store/v10"; exit; fi\n[[ "$1" == install ]] && exit 0\n[[ "$1" == run ]] && shift\nif [[ "$1" == test ]]; then exec sh -c "$(node -p 'require(\"./package.json\").scripts.test')"; fi\nshift\nexec sh build.sh "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'codex'),
    '#!/usr/bin/env bash\nwhile [[ "$1" != -- ]]; do shift; done\nshift\n[[ "$1" == unshare ]] && shift 2\nexec "$@" >/dev/null 2>&1\n',
    { mode: 0o755 },
  );
}

it('publishes a standalone blob only with an independent host grant', async () => {
  const root = tempDir('standalone-publish-blob-');
  const seed = join(root, 'seed');
  const game = join(root, 'game');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const blobRoot = join(root, 'blob-root');
  for (const path of [seed, game, home, bin]) mkdirSync(path, { recursive: true });
  writeGame(seed, 'standalone');
  cpSync(join(seed, 'games/blobs'), game, { recursive: true });
  writeFileSync(join(game, '.gitignore'), 'node_modules/\ndist/\n');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', game, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/o/games.git');
  const bytes = 'synthetic fixture bytes';
  const hash = createHash('sha256').update(bytes).digest('hex');
  const rights = { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null };
  const entry = {
    id: 't3:blobs/fixture',
    sha256: hash,
    path: 'audio/fixture.ogg',
    source: 'blob',
    license: 'CC0-1.0',
    rights,
    credit: {
      pack: 'fixture',
      title: 'Fixture',
      licenseSource: 'Synthetic',
      attribution: 'none required',
      source: { label: 'fixture' },
    },
    added: '2026-12-15',
  };
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [entry] }),
  );
  appendFileSync(join(game, 'build.sh'), `\ntest "$(cat "$OGM_BLOB_ROOT/blobs/sha256/${hash}")" = '${bytes}'\n`);
  git('add', '-A');
  git('commit', '-qm', 'standalone blob fixture');
  const sha = git('rev-parse', 'HEAD');
  mkdirSync(join(blobRoot, 'blobs/sha256'), { recursive: true });
  writeFileSync(join(blobRoot, 'blobs/sha256', hash), bytes);
  const grants = join(home, '.config/ogm/blob-grants', createHash('sha256').update('o/games').digest('hex'));
  mkdirSync(grants, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(grants, 'g_blobs.json'),
    JSON.stringify({
      version: 1,
      gameId: 'g_blobs',
      slug: 'blobs',
      repo: 'o/games',
      blobs: [{ sha256: hash, license: entry.license, rights }],
    }),
    { mode: 0o600 },
  );
  mkdirSync(join(home, '.config/ogm/env'), { recursive: true });
  writeFileSync(
    join(home, '.config/ogm/env/api.env'),
    'OGM_INTERNAL_TOKEN=fixture-token-12345678\nOGM_APP_ORIGIN=https://play.example\nOGM_GAMES_ORIGIN=https://games.example\n',
  );
  writeSandboxStubs(bin);
  const observed = { uploads: 0, hash: '' };
  const server = publishServer(game, sha, observed);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await expectOldApiRefused(api, game, sha, home);
    expect(observed.uploads).toBe(0);
    const result = await gm(['publish', 'blobs', '--api', api, '--checkout', game, '--sha', sha, '--json'], {
      home,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        OGM_BLOB_ROOT: blobRoot,
        OGM_ASSETS_ROOT: preparedLibrary(),
        BUILD_ARGS_LOG: join(root, 'build-args'),
        BUILD_ENV_LOG: join(root, 'build-env'),
        OGM_QA_GM: 'true',
        OGM_QA_GAME_BOOT: 'true',
        OGM_QA_GAME_PLAY: 'true',
        OGM_QA_GAME_HEALTH_QUEUE: 'true',
      },
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(observed.uploads).toBe(1);
    expect(JSON.parse(result.out.at(-1)!).artifactSha256).toBe(observed.hash);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
}, 90_000);
