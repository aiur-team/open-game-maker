import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/publish/index.js';
import { preparedLibrary } from './assets-fixture.js';
import { tempDir } from './helpers.js';
import { operatorGame, writeGame } from './publish-game-fixture.js';

function publishServer(
  game: string,
  observed: {
    uploads: number;
    hash: string;
    binding: string;
    bindingSupported: boolean;
    servingSha: string;
    latestBuildSha: string | null;
  },
) {
  return createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.method === 'GET' && request.url === '/internal/operator/games/blobs')
        response.end(
          JSON.stringify({
            ...operatorGame('', game, observed.servingSha),
            ...(observed.bindingSupported ? { publishBindingVersion: 1 } : {}),
            build: observed.latestBuildSha ? { gitSha: observed.latestBuildSha } : null,
            servingBuild: { id: 'build_old', gitSha: observed.servingSha, releaseId: 'rel_fixture' },
          }),
        );
      else if (request.method === 'POST' && request.url?.endsWith('/publish-checks')) {
        response.statusCode = 201;
        response.end('{"id":"pc_fixture","result":"passed"}');
      } else if (request.method === 'POST' && request.url?.endsWith('/builds')) {
        observed.uploads++;
        observed.hash = createHash('sha256').update(Buffer.concat(chunks)).digest('hex');
        observed.binding = String(request.headers['x-gm-expected-binding'] ?? '');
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

function bindingFor(game: string) {
  return Buffer.from(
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
}

function writeSandboxStubs(bin: string, denied: string[]) {
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/usr/bin/env bash
set -eu
if [[ "$*" == "store path" ]]; then
  echo "$npm_config_store_dir/v10"
  exit
fi
if [[ "$1" == install ]]; then
  test "$(cat "$npm_config_store_dir/seed-entry")" = 'seeded dependency'
  printf 'install changed the local copy' > "$npm_config_store_dir/seed-entry"
  exit
fi
[[ "$1" == run ]] && shift
if [[ "$1" == test ]]; then exec sh -c "$(node -p 'require("./package.json").scripts.test')"; fi
shift
exec sh build.sh "$@"
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'codex'),
    `#!/usr/bin/env node
const fs = require('node:fs');
const config = fs.readFileSync(process.env.CODEX_HOME + '/config.toml', 'utf8');
const denied = ${JSON.stringify(denied.map((path) => `${JSON.stringify(path)} = "deny"`))};
if (!denied.every((line) => config.includes(line))) process.exit(37);
const args = process.argv.slice(process.argv.indexOf('--') + 1);
if (args[0] === 'unshare') args.splice(0, 2);
process.exit(require('node:child_process').spawnSync(args[0], args.slice(1), { stdio: 'ignore' }).status ?? 1);
`,
    { mode: 0o755 },
  );
}

function setupStandaloneGame() {
  const root = tempDir('standalone-publish-blob-');
  const seed = join(root, 'seed');
  const game = join(root, 'game');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const blobRoot = join(root, 'blob-root');
  const data = join(root, 'registry');
  const neighbour = join(root, 'neighbour');
  for (const path of [seed, game, home, bin, data, neighbour]) mkdirSync(path, { recursive: true });
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec('create table game_daemons (checkout_path text not null)');
  const register = db.prepare('insert into game_daemons (checkout_path) values (?)');
  register.run(game);
  register.run(neighbour);
  db.close();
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
  git('commit', '-qm', 'previous release fixture');
  const previousSha = git('rev-parse', 'HEAD');
  mkdirSync(join(game, 'release-notes'));
  writeFileSync(
    join(game, 'release-notes/fixture.json'),
    JSON.stringify({ impact: 'patch', text: 'Refresh the fixture release.' }),
  );
  git('add', 'release-notes');
  git('commit', '-qm', 'standalone blob fixture');
  const sha = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-qm', 'newer release fixture');
  const newerSha = git('rev-parse', 'HEAD');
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
    `OGM_INTERNAL_TOKEN=fixture-token-12345678\nOGM_APP_ORIGIN=https://play.example\nOGM_GAMES_ORIGIN=https://games.example\nOGM_DATA_DIR=${data}\n`,
  );
  writeSandboxStubs(bin, [
    game,
    neighbour,
    data,
    join(home, '.local/state/ogm/standalone'),
    join(home, '.local/state/ogm/publish'),
  ]);
  return { root, game, home, bin, blobRoot, previousSha, sha, newerSha };
}

it('publishes a bound standalone build from its trusted offline cache and independent blob grant', async () => {
  const { root, game, home, bin, blobRoot, previousSha, sha, newerSha } = setupStandaloneGame();
  const observed = {
    uploads: 0,
    hash: '',
    binding: '',
    bindingSupported: false,
    servingSha: previousSha,
    latestBuildSha: null as string | null,
  };
  const server = publishServer(game, observed);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const binding = bindingFor(game);
    const out: string[] = [];
    const err: string[] = [];
    const assetsRoot = preparedLibrary();
    const ctx: GmContext = {
      cwd: root,
      home,
      assetsRoot,
      skillsDir: null,
      config: { verifySoftwareGl: false, verifyQueue: false },
      json: true,
      limit: 100,
      fields: null,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      emit: () => undefined,
      blobRoot,
      blocklistFile: null,
      env: {
        PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter),
        OGM_BLOB_ROOT: blobRoot,
        OGM_ASSETS_ROOT: assetsRoot,
        BUILD_ARGS_LOG: join(root, 'build-args'),
        BUILD_ENV_LOG: join(root, 'build-env'),
        OGM_QA_GM: 'true',
        OGM_QA_GAME_BOOT: 'true',
        OGM_QA_GAME_PLAY: 'true',
        OGM_QA_BLOBS_ONLINE: 'true',
        OGM_QA_GAME_HEALTH_QUEUE: 'true',
      },
    };
    const publish = () => command.run(ctx, ['blobs'], { api, checkout: game, sha, 'expected-binding': binding });
    await expect(publish()).rejects.toThrow('standalone publish binding');
    observed.bindingSupported = true;
    for (const serving of [sha, newerSha]) {
      observed.servingSha = serving;
      await expect(publish()).rejects.toThrow('already serving or older than a registered build');
    }
    observed.servingSha = previousSha;
    observed.latestBuildSha = newerSha;
    await expect(publish()).rejects.toThrow('already serving or older than a registered build');
    observed.latestBuildSha = sha;
    await expect(publish()).rejects.toThrow('standalone dependency seed');
    expect(observed.uploads).toBe(0);
    const seedDir = join(
      home,
      '.config/ogm/pnpm-ci-store',
      createHash('sha256').update('o/games').digest('hex'),
      'blobs',
      'v10',
    );
    mkdirSync(seedDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(seedDir, 'seed-entry'), 'seeded dependency');
    expect(await publish(), err.join('\n')).toBe(0);
    expect(observed.uploads).toBe(1);
    expect(observed.binding).toBe(binding);
    expect(JSON.parse(out.at(-1)!).artifactSha256).toBe(observed.hash);
    expect(readFileSync(join(seedDir, 'seed-entry'), 'utf8')).toBe('seeded dependency');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
}, 90_000);
