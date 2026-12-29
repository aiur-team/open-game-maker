import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { git, operatorGame, writeGame } from './publish-game-fixture.js';

const TOKEN = 'internal-token-for-change-tests';
const BYTES = 'a licensed original';
const HASH = createHash('sha256').update(BYTES).digest('hex');
const OTHER = 'another licensed original';
const OTHER_HASH = createHash('sha256').update(OTHER).digest('hex');
const asset = (id: string, sha256: string) => ({
  ...{ id, sha256, path: 'fonts/title.ttf', source: 'blob', license: 'LicenseRef-test', added: '2026-12-06' },
  rights: { uses: ['in-game'], audience: 'public', redistribution: 'in-build', attribution: null },
  credit: {
    ...{ pack: 'blobs:fixture', title: 'A font', licenseSource: 'Synthetic test data', attribution: 'none required' },
    source: { label: 'test fixture' },
  },
});

let server: Server;
let work: { kind: 'preview' | 'publish'; commit: string } | undefined;
let calls: { path: string; sha?: string; body: Buffer }[];
let root: string;
let origin: string;
let home: string;
let main: string;
let log: string;

/** What the game's build does in the sandbox; it stands for code that somebody else wrote. */
const buildScript = (lines: string) => {
  const file = join(origin, 'games/blobs/build.sh');
  writeFileSync(file, `${lines}\n${readFileSync(file, 'utf8')}`);
};
const commit = (message: string) => {
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', message);
  return git(origin, 'rev-parse', 'HEAD');
};
const lock = (assets: unknown[]) =>
  writeFileSync(
    join(origin, 'games/blobs/assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'side', audience: 'public', assets }),
  );

beforeEach(async () => {
  root = tempDir('gm-change-');
  origin = join(root, 'origin');
  home = join(root, 'home');
  log = join(root, 'log');
  calls = [];
  for (const folder of [origin, log, join(root, 'bin'), join(root, 'data'), join(home, '.config/ogm/env')])
    mkdirSync(folder, { recursive: true });
  git(origin, 'init', '-q', '-b', 'main');
  writeGame(origin, 'game');
  lock([asset('t3:blobs/title', HASH)]);
  const pkg = join(origin, 'games/blobs/package.json');
  const json = JSON.parse(readFileSync(pkg, 'utf8')) as { scripts: Record<string, string> };
  json.scripts.build = 'gm build assets --tier mobile && sh build.sh';
  writeFileSync(pkg, JSON.stringify(json));
  main = commit('the game');
  const checkout = join(root, 'checkout');
  execFileSync('git', ['clone', '-q', origin, checkout]);
  git(origin, 'switch', '-qc', 'outside/change');
  const blobs = join(root, 'blob-store/blobs/sha256');
  mkdirSync(blobs, { recursive: true });
  writeFileSync(join(blobs, HASH), BYTES);
  writeFileSync(join(blobs, OTHER_HASH), OTHER);
  const db = new DatabaseSync(join(root, 'data/ogm.sqlite3'));
  db.exec('create table game_daemons (checkout_path text not null)');
  db.close();

  const tool = (name: string, lines: string[]) => {
    writeFileSync(join(root, 'bin', name), ['#!/usr/bin/env bash', 'set -eu', ...lines, ''].join('\n'));
    chmodSync(join(root, 'bin', name), 0o755);
  };
  tool('pnpm', [
    'if [[ "$*" == "store path" ]]; then printf "%s\\n" "$HOME/.local/share/pnpm/store/v10"; exit 0; fi',
    `printf "%s %s\\n" "\${SANDBOX_PROFILE:-host}" "$*" >> "${log}/pnpm"`,
    '[[ $1 == install ]] && exit 0',
    'if [[ $1 == exec ]]; then shift; exec "$@"; fi',
    'exec sh -c "$(node -p \'require("./package.json").scripts.test\')"',
  ]);
  tool('codex', [
    'export SANDBOX_PROFILE=$3',
    `cp "$CODEX_HOME/config.toml" "${log}/$3.toml"`,
    'while [[ "$1" != -- ]]; do shift; done',
    'shift',
    '[[ "$1" == unshare ]] && shift 2',
    /* The studio's own step: it sees the original, and leaves what players get. */
    `if [[ $SANDBOX_PROFILE == gameassets ]]; then echo "$*" > "${log}/assets"; find "$OGM_BLOB_ROOT" -type f -exec cat {} + > "${log}/original"; exit 0; fi`,
    'exec "$@" >/dev/null 2>&1',
  ]);

  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = request.url!.replace('/internal/operator/', '');
      const sha = request.headers['x-gm-sha'] as string | undefined;
      const answer = (status: number, body?: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(body === undefined ? undefined : JSON.stringify(body));
      };
      if (request.headers['x-ogm-internal'] !== TOKEN) return answer(401, {});
      if (request.method === 'GET' && path === 'games/blobs')
        return answer(200, { ...operatorGame('games/blobs', checkout, main), outsideCode: true });
      calls.push({ path, body: Buffer.concat(chunks), ...(sha ? { sha } : {}) });
      if (path === 'changes/next')
        return work ? answer(200, { gameId: 'g_blobs', slug: 'blobs', change: 7, ...work }) : answer(204);
      if (path.endsWith('/failed')) return answer(204);
      if (path.endsWith('/preview')) return answer(201, { buildId: 'preview-1' });
      if (path.endsWith('/publish-checks')) return answer(201, { id: 'pc_test', result: 'passed' });
      return answer(422, { state: 'failed', reason: 'auto_publish_failed', errors: ['no licence for a sound'] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  writeFileSync(
    join(home, '.config/ogm/env/api.env'),
    `OGM_INTERNAL_TOKEN=${TOKEN}\nOGM_API_PORT=${port}\nOGM_DATA_DIR=${join(root, 'data')}\n`,
  );
}, 60_000);

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const build = () =>
  gm(['change', 'build'], {
    home,
    env: {
      // eslint-disable-next-line no-restricted-properties -- the stand-ins run beside the tools of this machine
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      ...{ BUILD_ARGS_LOG: join(log, 'args'), BUILD_ENV_LOG: join(log, 'env') },
      ...{ OGM_ASSETS_ROOT: join(root, 'assets-local'), OGM_BLOB_ROOT: join(root, 'blob-store') },
      GITHUB_TOKEN: 'test-token',
    },
  });
const sent = (end: string) => calls.filter(({ path }) => path === `changes/g_blobs/7/${end}`);
const refusal = () => JSON.parse(sent('failed')[0]!.body.toString()) as { check: string; detail?: string };

it('does nothing when no change waits', async () => {
  work = undefined;
  expect((await build()).code).toBe(0);
  expect(calls.map(({ path }) => path)).toEqual(['changes/next']);
});

it('builds a preview without an original, a token or a hook in reach of the code from outside', async () => {
  buildScript(
    [
      `printf "%s|%s|%s" "\${OGM_ASSETS_ROOT:-}" "\${OGM_BLOB_ROOT:-}" "\${OGM_PUBLISH_STAGED_ASSETS:-}" > "${log}/roots"`,
      `grep -rl --exclude=build.sh "${BYTES}" ../../.. > "${log}/found" || true`,
    ].join('\n'),
  );
  const sha = commit('change');
  work = { kind: 'preview', commit: sha };
  const run = await build();
  expect(run.err).toEqual([]);
  expect(sent('failed')).toEqual([]);
  const [preview] = sent('preview');
  expect(preview!.sha).toBe(sha);
  writeFileSync(join(root, 'preview.tgz'), preview!.body);
  const files = execFileSync('tar', ['-tzf', join(root, 'preview.tgz')], { encoding: 'utf8' });
  expect(files).toContain('./index.html');
  expect(files).not.toContain('release-notes');
  /* No record of the API, which are about builds that players may get. */
  expect(calls.map(({ path }) => path)).toEqual(['changes/next', 'changes/g_blobs/7/preview']);

  expect(readFileSync(join(log, 'original'), 'utf8')).toContain(BYTES);
  expect(readFileSync(join(log, 'assets'), 'utf8')).toMatch(
    /packages\/gm-cli\/dist\/index\.js build assets --tier mobile\n$/u,
  );
  expect(readFileSync(join(log, 'roots'), 'utf8')).toBe('||');
  expect(readFileSync(join(log, 'found'), 'utf8')).toBe('');
  expect(readFileSync(join(log, 'env'), 'utf8')).toBe('token= github= mode=production assets=\n');
  const pnpm = readFileSync(join(log, 'pnpm'), 'utf8').split('\n');
  expect(pnpm[0]).toBe(
    'gameinstall install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile --config.package-import-method=copy',
  );
  expect(pnpm[1]).toBe('gamebuilder exec sh -c sh build.sh --base=./ --mode=published');
  expect(existsSync(join(home, '.cache/ogm/publish-assets/blobs'))).toBe(false);
});

it('names the check that refused the change, and nothing that its code printed', async () => {
  buildScript('echo "stolen: $(cat /etc/hostname)" >&2; exit 3');
  work = { kind: 'preview', commit: commit('change') };
  expect((await build()).code).toBe(0);
  expect(refusal()).toEqual({ kind: 'preview', commit: work.commit, check: 'pnpm run build' });
  expect(sent('preview')).toEqual([]);
});

it('refuses a change that brings an original of the library along', async () => {
  lock([asset('t3:blobs/other', OTHER_HASH), asset('t3:blobs/title', HASH)]);
  work = { kind: 'preview', commit: commit('change') };
  await build();
  expect(refusal()).toMatchObject({ detail: expect.stringContaining('t3:blobs/other') as string });
  expect(refusal().detail).not.toContain('t3:blobs/title');
  expect(existsSync(join(log, 'original'))).toBe(false);
});

it('sends the build of main to the gate that every build passes, and reports its refusal', async () => {
  git(origin, 'switch', '-q', 'main');
  writeFileSync(join(origin, 'games/blobs/new.txt'), 'merged');
  work = { kind: 'publish', commit: commit('merged') };
  const run = await build();
  expect(run.code).toBe(0);
  const paths = calls.map(({ path }) => path);
  expect(paths).toContain('games/blobs/publish-checks');
  expect(paths).toContain('games/blobs/builds');
  expect(refusal()).toMatchObject({ kind: 'publish', check: 'release' });
  expect(refusal().detail).toContain('no licence for a sound');
});
