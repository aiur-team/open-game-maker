import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  readdirSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ORC, preparedLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';
import { isTestPath } from '../src/pr-review-check.js';
import { ReviewSubmission } from '@ogm/contracts';
import { git, operatorGame, restrictedAsset, writeGame, writePublishRightsFixtures } from './publish-game-fixture.js';
import type { ListedGame } from './publish-game-fixture.js';

const TOKEN = 'internal-token-for-publish-tests';

type Logged = { method: string; url: string; token: string; sha: string; body: Buffer };

let server: Server;
let api: string;
let requests: Logged[] = [];
let changedPrs = new Set<string>();
let checkRecords: unknown[] = [];
let uploadAnswer: { status: number; body: string } = { status: 201, body: '' };
let reviewAnswer = { status: 201, body: '{"id":"review-1","round":1,"state":"posted"}' };
let dispositionStatus = 200;
// Uploads still to drop by closing the connection without an answer, as a reset keep-alive socket does.
let dropUploads = 0;
// Uploads to answer with headers and then cut off mid-body, after the API has acted on them.
let breakUploads = 0;
// Release-gate refusals the recovery read returns for a failed publish.
let failedReasons: string[] = [];
let releaseOutcome: { publishResult: string; skipReason?: string } = { publishResult: 'published' };
let root: string;
let origin: string;
let checkout: string;
let bin: string;
let staleSha: string;
let remoteSha: string;
let instanceSha: string;
let brokenSha: string;
let unlistedSha: string;
let rightsShas: ReturnType<typeof writePublishRightsFixtures>;
let listedGame: ListedGame | undefined;
let gameRepoPath = 'games/blobs';
let fixturePublishedSha: string;
let slowSha: string;
let failingTestSha: string;
let hostTimeoutSha: string;
let stuckTimeoutSha: string;
let hangingRerunSha: string;
let assertionSha: string;
let failingInstallSha: string;
let slowInstallSha: string;
let captureSymlinkSha: string;
let smokeTestSha: string;
let wrongServeSha: string;
let mutatingSmokeSha: string;
let mutationSha: string;
let sourceMutationSha: string;
let untrackedMutationSha: string;

function gameCommit(message: string): void {
  appendFileSync(join(origin, 'games', 'blobs', 'build.sh'), `\n# ${message}\n`);
  git(origin, 'commit', '-qam', message);
}

function writeStandaloneGame(repo: string): void {
  git(repo, 'init', '-q', '-b', 'main');
  writeGame(repo, 'fork');
  cpSync(join(repo, 'games', 'blobs'), repo, { recursive: true });
  rmSync(join(repo, 'games'), { recursive: true });
}

beforeAll(async () => {
  root = tempDir('gm-publish-');
  // The instance repository's origin, a checkout that fetched it once, and origin's main moving on after that.
  origin = join(root, 'origin');
  mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  writeGame(origin, 'old');
  // Another game in the same repository, whose code names the asset it lists on its second line.
  const dusk = join(origin, 'games', 'dusk-helm');
  mkdirSync(join(dusk, 'src'), { recursive: true });
  const used = await gm(['assets', 'use', ORC, '--family', 'chunky-low-poly', '--pov', 'iso'], {
    cwd: dusk,
    env: { OGM_ASSETS_ROOT: preparedLibrary() },
  });
  expect(used.code).toBe(0);
  writeFileSync(join(dusk, 'src', 'main.ts'), `export {};\nspawn('${ORC}');\n`);
  mkdirSync(join(origin, 'docs', 'blobs'), { recursive: true });
  writeFileSync(
    join(origin, 'docs', 'blobs', 'decisions.json'),
    JSON.stringify([
      { id: 'enemies-first', status: 'open' },
      { id: 'loot-drop', status: 'asked' },
      { id: 'town-shop', status: 'open' },
    ]),
  );
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'old');
  staleSha = git(origin, 'rev-parse', 'HEAD');
  checkout = join(root, 'checkout');
  execFileSync('git', ['clone', '-q', origin, checkout]);
  writeGame(origin, 'new');
  git(origin, 'commit', '-qam', 'new (#42)');
  remoteSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'instance', 'main');
  writeFileSync(join(origin, 'package.json'), '{"private":true,"gameMaker":{"instance":true}}\n');
  mkdirSync(join(dusk, 'media'), { recursive: true });
  writeFileSync(join(dusk, 'media', 'unused.bin'), 'other game media');
  appendFileSync(
    join(origin, 'games', 'blobs', 'build.sh'),
    'test -f package.json && test -f ../../games/dusk-helm/src/main.ts\nif test -e ../../games/dusk-helm/media/unused.bin; then echo "unexpected sibling media in checkout" >&2; exit 1; fi\nprintf "sparse inputs verified\\n" > "$BUILD_ARGS_LOG.sparse"\n',
  );
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'instance checkout fixture');
  instanceSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-q', 'main');
  // A commit only origin has, on a side branch, whose build fails.
  git(origin, 'switch', '-qc', 'broken');
  writeFileSync(join(origin, 'games', 'blobs', 'build.sh'), 'echo "vite: cannot resolve ./src/main.ts" >&2\nexit 3\n');
  git(origin, 'commit', '-qam', 'broken');
  brokenSha = git(origin, 'rev-parse', 'HEAD');
  // A commit whose code names an asset its list does not hold.
  git(origin, 'switch', '-qc', 'unlisted', 'main');
  mkdirSync(join(origin, 'games', 'blobs', 'src'));
  writeFileSync(join(origin, 'games', 'blobs', 'src', 'main.ts'), "load('t1:kenney-mini-dungeon/wall@2.0');\n");
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'unlisted');
  unlistedSha = git(origin, 'rev-parse', 'HEAD');
  rightsShas = writePublishRightsFixtures(origin, join(root, 'blob-store'));
  git(origin, 'switch', '-qc', 'slow', 'main');
  writeFileSync(join(origin, 'games', 'blobs', 'build.sh'), 'sleep 2\n');
  git(origin, 'commit', '-qam', 'slow build fixture');
  slowSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'failing-install', 'main');
  writeFileSync(join(origin, '.fail-install'), 'yes');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'failing install fixture');
  failingInstallSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'slow-install', 'main');
  writeFileSync(join(origin, '.slow-install'), 'yes');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'slow install fixture');
  slowInstallSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'capture-symlink', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'build.sh'),
    'rm "$TMPDIR/stderr"\nln -s "$HOME/.config/ogm/env/api.env" "$TMPDIR/stderr"\nexit 9\n',
  );
  git(origin, 'commit', '-qam', 'capture symlink fixture');
  captureSymlinkSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'failing-test', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"exit 7"}}\n',
  );
  git(origin, 'commit', '-qam', 'failing test fixture');
  failingTestSha = git(origin, 'rev-parse', 'HEAD');
  /*
   * og#1641, core #2276: a test file that times out under host load passes only when it runs again alone on one worker
   * with a longer test and hook timeout.
   */
  const testScript = (name: string, body: string) => {
    git(origin, 'switch', '-qc', name, 'main');
    writeFileSync(join(origin, 'games', 'blobs', 'tests.sh'), body);
    writeFileSync(
      join(origin, 'games', 'blobs', 'package.json'),
      '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"vitest run"}}\n',
    );
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', `${name} fixture`);
    return git(origin, 'rev-parse', 'HEAD');
  };
  const slowFile = 'printf " FAIL  tests/slow.test.ts > plays two simulations\\nError: Test timed out in 120000ms.\\n"';
  hostTimeoutSha = testScript(
    'host-timeout',
    `printf "tests workers=%s files=%s\\n" "\${VITEST_MAX_WORKERS:-}" "$*" >> "$PNPM_LOG"\n` +
      `if [ "\${VITEST_MAX_WORKERS:-}" = 1 ] && [ "\${1#--testTimeout=}" != "$1" ] && [ "--hookTimeout=\${1#--testTimeout=}" = "$2" ] && [ "$3" = tests/slow.test.ts ] && [ $# = 3 ]; then exit 0; fi\n${slowFile}\nexit 1\n`,
  );
  stuckTimeoutSha = testScript('stuck-timeout', `${slowFile}\nexit 1\n`);
  /* core #2276: with its longer timeout, the rerun outlasts the whole test budget. */
  hangingRerunSha = testScript(
    'hanging-rerun',
    `if [ "\${VITEST_MAX_WORKERS:-}" = 1 ]; then sleep 20; fi\n${slowFile}\nexit 1\n`,
  );
  assertionSha = testScript(
    'assertion-failure',
    `${slowFile}\nprintf " FAIL  tests/rules.test.ts > scores\\nAssertionError: expected 1 to be 2\\n"\nexit 1\n`,
  );
  git(origin, 'switch', '-qc', 'smoke-test', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"gm test"}}\n',
  );
  git(origin, 'commit', '-qam', 'smoke test fixture');
  smokeTestSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'mutating-smoke', 'smoke-test');
  writeFileSync(join(origin, 'games', 'blobs', '.mutate-test'), 'yes');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'mutating smoke fixture');
  mutatingSmokeSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'wrong-serve', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"gm test --serve old-dist"}}\n',
  );
  git(origin, 'commit', '-qam', 'wrong serve fixture');
  wrongServeSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'mutating-test', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"printf changed > dist/index.html"}}\n',
  );
  git(origin, 'commit', '-qam', 'mutating test fixture');
  mutationSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'mutating-source', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"printf changed > manifest.json"}}\n',
  );
  git(origin, 'commit', '-qam', 'mutating source fixture');
  sourceMutationSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-qc', 'untracked-source', 'main');
  writeFileSync(
    join(origin, 'games', 'blobs', 'package.json'),
    '{"name":"blobs","private":true,"scripts":{"build":"sh build.sh","test":"printf generated > generated.ts"}}\n',
  );
  git(origin, 'commit', '-qam', 'untracked source fixture');
  untrackedMutationSha = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'switch', '-q', 'main');

  // pnpm stand-in: the scratch repository has nothing to install, and its build is one shell script.
  bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'set -eu',
      'if [[ "$*" == "store path" ]]; then printf "%s\\n" "$HOME/.local/share/pnpm/store/v10"; exit 0; fi',
      'printf "%s %s\\n" "${SANDBOX_PROFILE:-host}" "$*" >> "$PNPM_LOG"',
      'if [[ ${1:-} == install ]] && [[ -f .fail-install ]]; then echo "ERR_PNPM_EROFS cannot link the project" >&2; exit 9; fi',
      'if [[ ${1:-} == install ]] && [[ -f .slow-install ]]; then sleep 3; fi',
      'if [[ ${1:-} == install ]] && [[ -f .install-output ]]; then sh build.sh; exit 0; fi',
      '[[ ${1:-} == install ]] && exit 0',
      'if [[ ${1:-} == exec ]]; then touch dist/.test-mode; exit 0; fi',
      '[[ ${1:-} == run ]] && shift',
      'if [[ ${1:-} == test ]] && [[ "$(node -p \'require("./package.json").scripts.test\')" == "gm test" ]]; then test -f dist/.test-mode; if [[ -f .mutate-test ]]; then printf changed > dist/index.html; fi; exit; fi',
      /* Like pnpm 10, pass a `--` on to the test script instead of dropping it. */
      'if [[ ${1:-} == test ]]; then shift; exec sh -c "$(node -p \'require("./package.json").scripts.test\') \\"\\$@\\"" sh "$@"; fi',
      '[[ ${1:-} == build ]] && shift',
      '[[ ${1:-} == -- ]] && shift',
      'exec sh -c "$(node -p \'require("./package.json").scripts.build\') $*"',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  /* og#1641 fixtures: `vitest run [files]` runs the commit's tests.sh with the same file arguments. */
  writeFileSync(join(bin, 'vitest'), '#!/usr/bin/env bash\nshift\nexec sh tests.sh "$@"\n');
  chmodSync(join(bin, 'vitest'), 0o755);
  // Like the real sandbox, the stand-in delivers nothing the command writes to its stdout or stderr pipes.
  writeFileSync(
    join(bin, 'codex'),
    '#!/usr/bin/env bash\nexport SANDBOX_PROFILE=$3\nwhile [[ "$1" != -- ]]; do shift; done\nshift\n[[ "$1" == unshare ]] && shift 2\nexec "$@" >/dev/null 2>&1\n',
  );
  chmodSync(join(bin, 'codex'), 0o755);
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
if [[ \${GH_FAIL_PR:-} == "\${3:-}" ]]; then exit 1; fi
node -e 'const body = process.env.GH_EXECUTOR_PR === process.argv[1] ? "Automatic core bump to open-game-maker bd3aa15dd." : process.env.GH_NONE_PR === process.argv[1] ? "Prototype review: none" : "Closes #42\\nChanged per notes: fake-round\\n## Prototype review\\n**Works now:** walk around\\n**Known limitations:** no attack yet\\n**Weigh in on:** enemies-first, loot-drop, town-shop" + (process.env.GH_PLAY ? "\\nPlay: " + process.env.GH_PLAY : "") + (process.env.GH_EXTRA_TICKET ? "\\nRefs #99" : ""); process.stdout.write(JSON.stringify({body,headRefOid:"a".repeat(40),headRefName: process.env.GH_EXECUTOR_PR === process.argv[1] ? "executor/core-bump" : process.env.GH_CORE_PR === process.argv[1] ? "core-bump/abcdef123456" : "feature"}));' "$3"
`,
  );
  chmodSync(join(bin, 'gh'), 0o755);

  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      if (request.method === 'POST' && request.url === '/internal/operator/games/blobs/publish-checks') {
        checkRecords.push(JSON.parse(Buffer.concat(chunks).toString()));
        response.writeHead(201, { 'content-type': 'application/json' });
        response.end('{"id":"pc_test","result":"passed"}');
        return;
      }
      requests.push({
        method: request.method ?? '',
        url: request.url ?? '',
        token: String(request.headers['x-ogm-internal'] ?? ''),
        sha: String(request.headers['x-gm-sha'] ?? ''),
        body: Buffer.concat(chunks),
      });
      const json = (status: number, body: string) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(body);
      };
      if (request.headers['x-ogm-internal'] !== TOKEN) return json(401, '{"error":{"code":"unauthenticated"}}');
      if (request.method === 'GET' && request.url === '/internal/operator/release-checks?rejectedBuildId=build_held')
        return json(
          200,
          JSON.stringify({
            enabled: true,
            artifactReleaseGate: true,
            rejected: [],
            live: [],
            candidates: [{ gameId: 'g_blobs', slug: 'blobs', buildId: 'build_held', gitSha: remoteSha, designRev: 8 }],
          }),
        );
      if (
        request.method === 'POST' &&
        request.url === '/internal/operator/games/g_blobs/builds/build_held/release-check'
      )
        return json(200, JSON.stringify({ ...releaseOutcome, buildId: 'build_held' }));
      if (request.method === 'GET' && request.url?.startsWith('/internal/operator/games/blobs/review-change/'))
        return json(
          200,
          JSON.stringify({
            changedPerNotes: changedPrs.has(request.url!.split('/').at(-1)!.split('?')[0]!),
            ticket: '42',
            roundId: 'fake-round',
          }),
        );
      if (request.method === 'GET' && request.url === '/internal/operator/games/blobs') {
        return json(200, JSON.stringify(operatorGame(gameRepoPath, checkout, fixturePublishedSha, listedGame)));
      }
      if (
        request.method === 'GET' &&
        request.url?.match(/^\/internal\/operator\/games\/blobs\/review-sha\/[0-9a-f]{40}$/)
      )
        return json(200, '{"recorded":false}');
      if (request.method === 'GET' && request.url?.startsWith('/internal/operator/games/blobs/builds/')) {
        return json(
          200,
          JSON.stringify({
            state: 'failed',
            buildId: null,
            ...(failedReasons.length ? { failureReasons: failedReasons } : {}),
          }),
        );
      }
      if (request.method === 'POST' && request.url === '/internal/operator/games/blobs/builds') {
        if (dropUploads > 0) {
          dropUploads -= 1;
          return request.socket.destroy();
        }
        if (breakUploads > 0) {
          breakUploads -= 1;
          response.writeHead(201, { 'content-type': 'application/json', 'content-length': '100' });
          response.write('{"state":');
          return setTimeout(() => request.socket.destroy(), 20);
        }
        const answer = JSON.parse(uploadAnswer.body) as Record<string, unknown>;
        if (uploadAnswer.status === 201 && answer.publishResult === undefined) answer.publishResult = 'published';
        return json(uploadAnswer.status, JSON.stringify(answer));
      }
      if (
        request.method === 'POST' &&
        request.url?.match(/^\/internal\/operator\/games\/blobs\/builds\/[^/]+\/access$/)
      )
        return json(200, JSON.stringify({ url: 'https://games.example/d/g_blobs/build/secret/' }));
      if (request.method === 'POST' && request.url === '/internal/operator/games/blobs/prototype-reviews')
        return json(reviewAnswer.status, reviewAnswer.body);
      if (request.method === 'POST' && request.url?.endsWith('/prototype-review-check'))
        return json(dispositionStatus, '{}');
      if (request.method === 'GET' && request.url?.includes('/prototype-review'))
        return json(200, '{"recorded":true,"roundId":"review-1","round":1}');
      return json(404, '{"error":{"code":"game_not_found"}}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  server?.closeAllConnections();
  if (server) await new Promise((resolve) => server.close(resolve));
});

function hostHome(
  apiEnv = `OGM_INTERNAL_TOKEN=${TOKEN}\nOGM_API_PORT=1\nOGM_APP_ORIGIN=https://play.example\nOGM_GAMES_ORIGIN=https://games.example\n`,
): string {
  const home = tempDir('gm-publish-home-');
  mkdirSync(join(home, '.config', 'ogm', 'env'), { recursive: true });
  writeFileSync(join(home, '.config', 'ogm', 'env', 'api.env'), apiEnv);
  return home;
}

/** The checks that the hook runs after a publish; here each one passes at once. */
const QA_CHECKS = ['GM', 'GAME_BOOT', 'GAME_PLAY', 'BLOBS_ONLINE', 'GAME_HEALTH_QUEUE'];
async function publish(argv: string[], options: { home?: string; cwd?: string; env?: Record<string, string> } = {}) {
  const shaIndex = argv.indexOf('--sha');
  fixturePublishedSha = shaIndex >= 0 ? argv[shaIndex + 1]! : git(origin, 'rev-parse', 'refs/heads/main');
  const logs = tempDir('gm-publish-logs-');
  const home = options.home ?? hostHome();
  const env = {
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    PNPM_LOG: join(logs, 'pnpm'),
    BUILD_ARGS_LOG: join(logs, 'args'),
    BUILD_ENV_LOG: join(logs, 'env'),
    OGM_ASSETS_ROOT: join(root, 'assets-local'),
    ...Object.fromEntries(QA_CHECKS.map((check) => [`OGM_QA_${check}`, 'true'])),
    GITHUB_TOKEN: 'test-token',
    ...options.env,
  };
  requests = [];
  checkRecords = [];
  const result = await gm(['publish', ...argv], { home, env, ...(options.cwd ? { cwd: options.cwd } : {}) });
  const read = (name: string) => (existsSync(join(logs, name)) ? readFileSync(join(logs, name), 'utf8') : '');
  return {
    ...result,
    home,
    pnpm: read('pnpm'),
    args: read('args'),
    buildEnv: read('env'),
    cache: read('args.cache'),
    sparse: read('args.sparse'),
  };
}

async function publishListed(
  sha: string,
  instanceAudience: ListedGame['instanceAudience'],
  repoVisibility: ListedGame['repoVisibility'] = 'private',
) {
  listedGame = { instanceAudience, repoVisibility };
  const previousUpload = uploadAnswer;
  uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_family","buildId":"build_family"}' };
  try {
    return await publish(['blobs', '--sha', sha, '--api', api], { env: { OGM_BLOB_ROOT: join(root, 'blob-store') } });
  } finally {
    listedGame = undefined;
    uploadAnswer = previousUpload;
  }
}

describe('gm publish', () => {
  it('builds a standalone npm fork in the same offline sandbox and records the matching checks', async () => {
    const upstream = join(root, 'npm-fork');
    const copy = join(root, 'npm-checkout');
    mkdirSync(upstream);
    writeStandaloneGame(upstream);
    writeFileSync(join(upstream, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
    writeFileSync(join(upstream, 'manifest.json'), '{"upstream":"web manifest"}');
    writeFileSync(join(upstream, 'design/design.json'), '{"upstream":true}');
    const npm = join(dirname(realpathSync(process.execPath)), 'npm');
    execFileSync(npm, ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], {
      cwd: upstream,
      env: { PATH: `${dirname(npm)}:${process.env.PATH ?? ''}`, HOME: root },
    });
    appendFileSync(join(upstream, 'build.sh'), '\ntest "$OGM_BUILD_OUTPUT_DIR" = "$PWD/dist"\n');
    git(upstream, 'add', '-A');
    git(upstream, 'commit', '-qm', 'standalone fork');
    execFileSync('git', ['clone', '-q', upstream, copy]);
    const sha = git(upstream, 'rev-parse', 'HEAD');
    const home = hostHome();
    const repoHash = createHash('sha256').update('o/games').digest('hex');
    const seedCache = join(home, '.config', 'ogm', 'npm-cache', repoHash, 'blobs');
    const sharedCache = join(home, '.local/share/pnpm/store/v10/npm-cache', repoHash, 'blobs');
    mkdirSync(seedCache, { recursive: true });
    mkdirSync(sharedCache, { recursive: true });
    writeFileSync(join(seedCache, 'sentinel'), 'private seed');
    writeFileSync(join(sharedCache, 'sentinel'), 'shared');
    const unavailablePnpm = join(root, 'unavailable-pnpm');
    mkdirSync(unavailablePnpm);
    writeFileSync(join(unavailablePnpm, 'pnpm'), '#!/bin/sh\nprintf "pnpm is unavailable\\n" >&2\nexit 1\n', {
      mode: 0o755,
    });
    writeFileSync(
      join(bin, 'npm'),
      [
        '#!/usr/bin/env bash',
        'set -eu',
        'test -z "${npm_config_store_dir+x}"',
        'if grep -Fq "$HOME/.local/share/pnpm/store" "$CODEX_HOME/config.toml"; then exit 1; fi',
        'printf "%s %s\\n" "${SANDBOX_PROFILE:-host}" "$*" >> "$PNPM_LOG"',
        'if [[ $1 == ci ]]; then test "$(cat "$npm_config_cache/sentinel")" = "private seed"; printf changed > "$npm_config_cache/sentinel"; fi',
        `exec ${JSON.stringify(npm)} "$@"`,
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
    gameRepoPath = '';
    try {
      const run = await publish(['blobs', '--api', api, '--checkout', copy, '--sha', sha], {
        home,
        env: {
          PATH: `${unavailablePnpm}:${bin}:${process.env.PATH ?? ''}`,
          npm_config_store_dir: join(home, '.local/share/pnpm/store/v10'),
        },
      });
      expect(run.err).toEqual([]);
      expect(run.code).toBe(0);
      expect(run.pnpm).toContain('npminstall ci --offline --include=dev --no-audit --no-fund');
      expect(run.pnpm).toContain('gamebuilder run build');
      expect(run.pnpm).toContain('gametest run test');
      expect(checkRecords).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            gitSha: sha,
            checks: expect.arrayContaining([
              { name: 'npm run build', result: 'passed' },
              { name: 'npm run test', result: 'passed' },
            ]),
          }),
        ]),
      );
      expect(git(upstream, 'rev-parse', 'HEAD')).toBe(sha);
      expect(readFileSync(join(seedCache, 'sentinel'), 'utf8')).toBe('private seed');
      expect(readFileSync(join(sharedCache, 'sentinel'), 'utf8')).toBe('shared');
      const upload = requests.find(({ url }) => url.endsWith('/builds'))!;
      const archive = join(root, 'npm-publish.tgz');
      writeFileSync(archive, upload.body);
      expect(JSON.parse(execFileSync('tar', ['-xzOf', archive, './manifest.json'], { encoding: 'utf8' }))).toEqual({
        id: 'blobs',
        sdk: '1.0.0',
        uiLibrary: 'ui-library/index.html',
      });
      expect(execFileSync('tar', ['-xzOf', archive, './ui-library/index.html'], { encoding: 'utf8' })).toContain(
        '<title>Game UI gallery</title>',
      );
      expect(JSON.parse(execFileSync('tar', ['-xzOf', archive, './design/design.json'], { encoding: 'utf8' }))).toEqual(
        {
          schemaVersion: 1,
          globals: {},
          entities: {},
        },
      );

      const pkg = JSON.parse(readFileSync(join(upstream, 'package.json'), 'utf8'));
      pkg.scripts.test = 'gm test --out shots/requested';
      pkg.scripts['ogm:test-build'] = 'node test-build.cjs';
      writeFileSync(join(upstream, 'package.json'), JSON.stringify(pkg));
      writeFileSync(
        join(upstream, 'test-build.cjs'),
        [
          "const fs = require('node:fs');",
          'const output = process.env.OGM_BUILD_OUTPUT_DIR;',
          "if (fs.existsSync(output + '/index.html')) throw new Error('test build inherited production output');",
          'fs.mkdirSync(output, { recursive: true });',
          "fs.writeFileSync(output + '/test-only', 'test');",
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(bin, 'gm'),
        '#!/bin/sh\nset -eu\ntest "$1" = test\ntest -f "$OGM_BUILD_OUTPUT_DIR/test-only"\nshift\nwhile [ "$#" -gt 0 ]; do test "$1" = --out; out="$2"; shift 2; done\nmkdir -p "$out"\nprintf report > "$out/report.txt"\n',
        { mode: 0o755 },
      );
      git(upstream, 'add', '-A');
      git(upstream, 'commit', '-qm', 'add test build');
      const testSha = git(upstream, 'rev-parse', 'HEAD');
      const tested = await publish(['blobs', '--api', api, '--checkout', copy, '--sha', testSha], { home });
      expect(tested.code, tested.err.join('\n')).toBe(0);
      expect(tested.pnpm).toContain('gamebuilder run ogm:test-build');
      expect(tested.pnpm).toMatch(/gametest run test -- --out .*\/test-reports/);

      appendFileSync(
        join(upstream, 'test-build.cjs'),
        "require('node:fs').symlinkSync('test-only', process.env.OGM_BUILD_OUTPUT_DIR + '/test-link');\n",
      );
      git(upstream, 'commit', '-qam', 'include a link in test output');
      const linkedSha = git(upstream, 'rev-parse', 'HEAD');
      const linked = await publish(['blobs', '--api', api, '--checkout', copy, '--sha', linkedSha], { home });
      expect(linked.code).toBe(1);
      expect(linked.err.join('\n')).toContain('fork publish builds cannot contain symbolic links');
      expect(requests.some(({ url }) => url.endsWith('/builds'))).toBe(false);

      pkg.scripts = { prepare: pkg.scripts.build, build: 'node -e ""', test: 'node -e ""' };
      writeFileSync(join(upstream, 'package.json'), JSON.stringify(pkg));
      git(upstream, 'commit', '-qam', 'move the output step into dependency installation');
      const installOnlySha = git(upstream, 'rev-parse', 'HEAD');
      const installOnly = await publish(['blobs', '--api', api, '--checkout', copy, '--sha', installOnlySha], { home });
      expect(installOnly.pnpm).toContain('gamebuilder run build');
      expect(installOnly.code, installOnly.err.join('\n')).toBe(1);
      expect(installOnly.err.join('\n')).toContain('cannot snapshot the production build');
      expect(requests.some(({ url }) => url.endsWith('/builds'))).toBe(false);
    } finally {
      gameRepoPath = 'games/blobs';
    }
  });

  it.each([
    {
      name: 'an ignored file created outside the standalone output paths',
      prepare: (repo: string) => {
        appendFileSync(join(repo, '.gitignore'), '\n/local-input.txt\n');
        appendFileSync(join(repo, 'build.sh'), '\nprintf local > local-input.txt\n');
      },
      check: 'source integrity',
      detail: 'the game checks left ignored files outside dependency, asset, and build output paths',
    },
    {
      name: 'linked build output',
      prepare: (repo: string) => appendFileSync(join(repo, 'build.sh'), '\nln -s index.html dist/index-copy.html\n'),
      check: 'production snapshot',
      detail: 'fork publish builds cannot contain symbolic links',
    },
    {
      name: 'linked repository metadata',
      prepare: (repo: string) => symlinkSync('manifest.json', join(repo, 'achievements.json')),
      check: 'production snapshot',
      detail: 'fork publish metadata must be a regular file inside its workspace: achievements.json',
    },
    {
      name: 'production output left behind by installation',
      prepare: (repo: string) => {
        writeFileSync(join(repo, '.install-output'), '');
        writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { build: 'true', test: 'true' } }));
      },
      check: 'production snapshot',
      detail: 'cannot snapshot the production build',
    },
    {
      name: 'production output left behind for a test build',
      prepare: (repo: string) => {
        writeFileSync(
          join(repo, 'package.json'),
          JSON.stringify({ scripts: { build: 'sh build.sh', test: 'gm test' } }),
        );
      },
      check: 'test-mode build',
      detail: "the game's test-mode build failed",
    },
    {
      name: 'a blob with only the fork lockfile as authorization',
      prepare: (repo: string) =>
        writeFileSync(
          join(repo, 'assets.lock.json'),
          JSON.stringify({
            version: 1,
            family: 'chunky-low-poly',
            pov: 'iso',
            assets: [
              {
                id: 't3:demo/portrait',
                sha256: 'a'.repeat(64),
                path: 'source-assets/portrait.png',
                source: 'blob',
                license: 'LicenseRef-made-by-agent',
                rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
                added: '2026-12-04',
              },
            ],
          }),
        ),
      check: 'asset rights and files',
      detail: 'blob t3:demo/portrait has no trusted per-game authorization',
    },
  ])('refuses $name in a standalone pnpm publish', async ({ prepare, check, detail }) => {
    const upstream = tempDir('gm-publish-standalone-');
    writeStandaloneGame(upstream);
    prepare(upstream);
    git(upstream, 'add', '-A');
    git(upstream, 'commit', '-qm', 'standalone publish fixture');
    const sha = git(upstream, 'rev-parse', 'HEAD');
    gameRepoPath = '';
    try {
      const result = await publish(['blobs', '--api', api, '--checkout', upstream, '--sha', sha], {
        env: { OGM_ASSETS_ROOT: preparedLibrary() },
      });
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toContain(detail);
      expect(checkRecords).toContainEqual(
        expect.objectContaining({ checks: expect.arrayContaining([{ name: check, result: 'failed' }]) }),
      );
      expect(requests.some(({ url }) => url.endsWith('/builds'))).toBe(false);
    } finally {
      gameRepoPath = 'games/blobs';
    }
  });

  it('refuses a linked standalone package manifest before invoking the build', async () => {
    const upstream = tempDir('gm-publish-linked-package-');
    writeStandaloneGame(upstream);
    const pkg = join(upstream, 'package.json');
    cpSync(pkg, join(upstream, 'package-metadata.json'));
    rmSync(pkg);
    symlinkSync('package-metadata.json', pkg);
    git(upstream, 'add', '-A');
    git(upstream, 'commit', '-qm', 'linked package manifest');
    const sha = git(upstream, 'rev-parse', 'HEAD');
    gameRepoPath = '';
    try {
      const result = await publish(['blobs', '--api', api, '--checkout', upstream, '--sha', sha]);
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toContain('standalone package.json must be a regular JSON file');
      expect(result.pnpm).not.toContain('run build');
      expect(requests.some(({ url }) => url.endsWith('/builds'))).toBe(false);
    } finally {
      gameRepoPath = 'games/blobs';
    }
  });

  it('uses external host tools with a filtered PATH for standalone publishing', async () => {
    const upstream = tempDir('gm-publish-host-tools-');
    writeStandaloneGame(upstream);
    git(upstream, 'add', '-A');
    git(upstream, 'commit', '-qm', 'standalone publish fixture');
    const sha = git(upstream, 'rev-parse', 'HEAD');
    const localBin = join(upstream, 'bin');
    mkdirSync(localBin);
    const hostBin = tempDir('gm-publish-external-bin-');
    const log = join(hostBin, 'tools.log');
    for (const [tool, executable] of Object.entries({
      git: '/usr/bin/git',
      tar: '/usr/bin/tar',
      pnpm: join(bin, 'pnpm'),
    })) {
      const report = `printf '%s %s\\n' '${tool}' "$PATH" >> "$HOST_TOOLS_LOG"`;
      writeFileSync(
        join(hostBin, tool),
        `#!/bin/sh\n${tool === 'pnpm' ? `if [ "$*" = 'store path' ]; then ${report}; fi` : report}\nexec ${JSON.stringify(executable)} "$@"\n`,
        { mode: 0o755 },
      );
    }
    gameRepoPath = '';
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
    try {
      const result = await publish(['blobs', '--api', api, '--checkout', upstream, '--sha', sha], {
        env: { PATH: `${localBin}:${hostBin}:${bin}:${process.env.PATH ?? ''}`, HOST_TOOLS_LOG: log },
      });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(result.pnpm.split('\n')).toContain('gamebuilder run build --base=./ --mode=published');
      const commands = readFileSync(log, 'utf8').trim().split('\n');
      expect(new Set(commands.map((entry) => entry.split(' ')[0]))).toEqual(new Set(['git', 'pnpm', 'tar']));
      expect(commands.every((entry) => !entry.includes(localBin))).toBe(true);
    } finally {
      gameRepoPath = 'games/blobs';
    }
  });

  it("builds the repository's remote main, not the checkout's stale origin/main, and prints the build and play link", async () => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
    expect(git(checkout, 'rev-parse', 'origin/main')).toBe(staleSha);
    const queueHome = join(tempDir('gm-publish-queue-'), 'home');
    const queue = join(bin, 'health-queue');
    writeFileSync(queue, '#!/bin/sh\nprintf "%s" "$HOME" > "$QUEUE_HOME_LOG"\n', { mode: 0o755 });

    // The token in the environment reaches the API and never the build.
    const run = await publish(['blobs', '--api', api], {
      env: {
        OGM_INTERNAL_TOKEN: TOKEN,
        GITHUB_TOKEN: 'private',
        OGM_QA_GAME_HEALTH_QUEUE: queue,
        QUEUE_HOME_LOG: queueHome,
      },
    });

    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(readFileSync(queueHome, 'utf8')).toBe(run.home);
    expect(run.out).toEqual([
      `building games/blobs at ${remoteSha}`,
      `published games/blobs at ${remoteSha}: build build_publish`,
      'play https://play.example/g/g_blobs?build=build_publish',
    ]);
    const upload = requests.find((r) => r.method === 'POST')!;
    expect(upload).toMatchObject({ url: '/internal/operator/games/blobs/builds', token: TOKEN, sha: remoteSha });
    expect(requests.some((r) => r.url.endsWith('/builds/build_publish/access'))).toBe(false);
    const review = requests.find((r) => r.url.endsWith('/prototype-reviews'))!;
    expect(JSON.parse(review.body.toString())).toMatchObject({
      track: 'prototype-publish',
      sourceTickets: ['42'],
      works: ['walk around'],
      limitations: ['no attack yet'],
      decisionIds: ['loot-drop', 'enemies-first', 'town-shop'],
      clipStatus: 'unchecked',
      media: [{ kind: 'build', ref: 'build_publish' }],
    });
    expect(ReviewSubmission.safeParse(JSON.parse(review.body.toString())).success).toBe(true);
    // The production build: relative base, published mode, the asset library, and never the operator's token.
    // #1570: only the install may write the pnpm store; the game's own build and tests run in the narrower profile.
    expect(run.pnpm).toContain('gameinstall install --frozen-lockfile');
    // The game's tests may serve on loopback (Blobs' voice renderer), so they get their own loopback-only profile.
    expect(run.pnpm).toContain('gametest run test');
    expect(run.pnpm).not.toMatch(/gameinstall (run|exec)/);
    expect(checkRecords).toContainEqual({
      gitSha: remoteSha,
      artifactSha256: createHash('sha256').update(upload.body).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'asset references', result: 'passed' },
        { name: 'asset rights and files', result: 'passed' },
        { name: 'dependency install', result: 'passed' },
        { name: 'pnpm run build', result: 'passed' },
        { name: 'production snapshot', result: 'passed' },
        { name: 'pnpm run test', result: 'passed' },
        { name: 'source integrity', result: 'passed' },
        { name: 'production build integrity', result: 'passed' },
        { name: 'publish artifact', result: 'passed' },
      ],
    });
    expect(run.args.trim()).toBe('--base=./ --mode=published');
    expect(run.buildEnv.trim()).toMatch(/token= github= mode=production assets=.*\/assets$/);
    const archive = join(tempDir('gm-publish-archive-'), 'upload.tgz');
    writeFileSync(archive, upload.body);
    const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' });
    for (const entry of ['./index.html', './manifest.json', './design/design.json', './credits.json']) {
      expect(listing).toContain(entry);
    }
    expect(execFileSync('tar', ['-xzOf', archive, './index.html'], { encoding: 'utf8' })).toContain('<!-- new -->');
    expect(JSON.parse(execFileSync('tar', ['-xzOf', archive, './manifest.json'], { encoding: 'utf8' }))).toMatchObject({
      uiLibrary: 'ui-library/index.html',
    });
    expect(run.out.join('\n')).not.toContain(TOKEN);
    // The scratch worktree and the archive are gone.
    expect(readdirSync(join(run.home, '.local', 'state', 'ogm', 'publish'))).toEqual([]);
    expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('checks out instance game inputs without other games media', async ({ skip }) => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
    const run = await publish(['blobs', '--api', api, '--sha', instanceSha]);
    if (run.err.some((line) => line.includes('aiur: destructive git target is not the agent workspace'))) skip();
    expect(run.code, run.err.join('\n')).toBe(0);
    expect(run.sparse).toBe('sparse inputs verified\n');
  });

  it("rebuilds the library's used-in index from main's games when it publishes main, and not for a --sha", async () => {
    const index = join(root, 'assets-local', 'index', 'used-in.json');
    const saved = () =>
      JSON.parse(readFileSync(index, 'utf8')) as { games: Record<string, { sha: string; assets: object }> };
    const originUrl = git(checkout, 'remote', 'get-url', 'origin');
    const record = (source: string) => ({ sha: staleSha, source, builtAt: 'then', assets: { [ORC]: [] } });
    mkdirSync(join(root, 'assets-local', 'index'), { recursive: true });

    // A half-written index is replaced, not a reason to keep stale usage.
    writeFileSync(index, '{"version": 1, "games": {');
    // The API built main but skipped the automatic release: main's code is still what the index must follow.
    uploadAnswer = {
      status: 201,
      body: '{"state":"done","jobId":"j_used","buildId":"build_used","publishResult":"skipped"}',
    };
    expect((await publish(['blobs', '--api', api])).code).toBe(0);
    expect(saved().games['dusk-helm']).toMatchObject({
      sha: remoteSha,
      assets: { [ORC]: [{ file: 'src/main.ts', line: 2 }] },
    });

    // A game this repository no longer holds is dropped; a game from another repository stays.
    writeFileSync(
      index,
      JSON.stringify({
        version: 1,
        games: { 'old-game': record(originUrl), 'shell-game': record('https://example.test/other.git') },
      }),
    );
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_used","buildId":"build_used"}' };
    expect((await publish(['blobs', '--api', api])).code).toBe(0);
    expect(Object.keys(saved().games).sort()).toEqual(['dusk-helm', 'shell-game']);

    // A side commit is not main: its references must not replace what main uses.
    rmSync(index);
    expect((await publish(['blobs', '--sha', staleSha, '--api', api])).code).toBe(0);
    expect(existsSync(index)).toBe(false);
  });

  it('does not expose old asset cache files to the publish build', async () => {
    const cache = join(checkout, 'games', 'blobs', '.gm', 'cache', 'assets');
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, 'sentinel'), 'reusable cache');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_cache","buildId":"build_cache"}' };

    const run = await publish(['blobs', '--sha', staleSha, '--api', api], {
      env: { OGM_INTERNAL_TOKEN: TOKEN, ASSET_CACHE_SENTINEL: 'reusable cache' },
    });

    expect(run.code).toBe(0);
    expect(run.err).toEqual([]);
    expect(readFileSync(join(cache, 'sentinel'), 'utf8')).toBe('reusable cache');
  });

  /* A fresh cache re-encoded every asset on every publish (Blobs ~20 min a publish, 2026-12-03). */
  it("seeds the asset cache from the game's own previous publish build, without the symlinks it left", async () => {
    const home = hostHome();
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_cache","buildId":"build_cache"}' };

    const first = await publish(['blobs', '--sha', staleSha, '--api', api], { home });
    const second = await publish(['blobs', '--sha', staleSha, '--api', api], { home });

    expect(first.code).toBe(0);
    expect(second.code).toBe(0);
    expect(first.cache).toBe('');
    expect(second.cache.split('\n').filter(Boolean)).toEqual(['entry']);
    expect(existsSync(join(home, '.cache', 'ogm', 'publish-assets', 'blobs', 'link'))).toBe(false);
  });

  /* #1281: the published review card plays the slice the merged PR reviewed, so its scenario rides on the build. */
  it('does not create a prototype review when all merged work is changed per notes', async () => {
    git(origin, 'switch', '-q', 'main');
    gameCommit('apply clear notes (#803)');
    remoteSha = git(origin, 'rev-parse', 'HEAD');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_clear","buildId":"build_clear"}' };
    changedPrs = new Set(['803']);
    const qa = join(bin, 'unexpected-review-check');
    writeFileSync(qa, '#!/bin/sh\necho unexpected-review-check >&2\nexit 1\n', { mode: 0o755 });
    try {
      const run = await publish(['blobs', '--api', api], {
        env: { OGM_INTERNAL_TOKEN: TOKEN, OGM_QA_GM: qa, GH_NONE_PR: '42' },
      });
      expect(run.code).toBe(0);
      expect(run.err.join('\n')).not.toContain('prototype review hook failed');
      expect(run.out.join('\n')).not.toContain('exit=1 qa-publish-review-check');
      expect(readFileSync(join(run.home, '.local/state/ogm/qa/game-publish/build_clear.play.log'), 'utf8')).toContain(
        'exit=0 qa-game-play',
      );
      expect(requests.some((entry) => entry.url.includes('/review-change/803?'))).toBe(true);
      expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(false);
      expect(requests.some((entry) => entry.url.endsWith('/prototype-review-check'))).toBe(true);
    } finally {
      changedPrs = new Set();
    }
  });

  it('keeps a review when a changed-notes PR also references other work', async () => {
    git(origin, 'switch', '-q', 'main');
    gameCommit('notes and other work (#804)');
    remoteSha = git(origin, 'rev-parse', 'HEAD');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_extra","buildId":"build_extra"}' };
    changedPrs = new Set(['804']);
    try {
      const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN, GH_EXTRA_TICKET: '1' } });
      expect(run.code).toBe(0);
      expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(true);
    } finally {
      changedPrs = new Set();
    }
  });

  it('skips clear changes while retaining a review for unrelated merged PRs', async () => {
    git(origin, 'switch', '-q', 'main');
    gameCommit('apply notes (#801)');
    gameCommit('new work (#802)');
    remoteSha = git(origin, 'rev-parse', 'HEAD');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_mixed","buildId":"build_mixed"}' };
    changedPrs = new Set(['801']);
    try {
      const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN } });
      expect(run.code).toBe(0);
      expect(requests.some((entry) => entry.url.includes('/review-change/801?'))).toBe(true);
      expect(requests.some((entry) => entry.url.includes('/review-change/802?'))).toBe(true);
      expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(true);
    } finally {
      changedPrs = new Set();
    }
  });

  /* #2094: a PR that only touches game tests shows the creator nothing, so it must not ask for a fallback review. */
  it('asks no review of a merged PR that changes only game tests', async () => {
    git(origin, 'switch', '-q', 'main');
    mkdirSync(join(origin, 'games', 'blobs', 'tests'), { recursive: true });
    writeFileSync(join(origin, 'games', 'blobs', 'tests', 'budget.test.ts'), 'export {};\n');
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', 'raise the boot budget (#805)');
    remoteSha = git(origin, 'rev-parse', 'HEAD');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_tests","buildId":"build_tests"}' };
    /* Reading #805's body fails, so any review check of it would raise an attention naming it. */
    const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN, GH_FAIL_PR: '805' } });
    expect(run.code).toBe(0);
    expect(run.err.join('\n')).not.toContain('#805');
    expect(requests.some((entry) => entry.url.includes('/review-change/805?'))).toBe(false);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(false);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-review-check'))).toBe(true);
  });

  /* #2094: a standalone game keeps level data and pages at the repository root; publish must still ask for their review. */
  it('treats only test files as invisible to the creator, at the repository root too', () => {
    expect(['design/level.json', 'index.html', 'games/blobs/src/main.ts'].filter(isTestPath)).toEqual([]);
    expect(
      ['tests/boot.ts', 'test/x.ts', 'games/blobs/tests/budget.test.ts', 'src/hud.spec.ts'].every(isTestPath),
    ).toBe(true);
  });

  it('carries the merged review Play link scenario onto the published build', async () => {
    git(origin, 'switch', '-q', 'main');
    gameCommit('wave three slice (#44)');
    remoteSha = git(origin, 'rev-parse', 'HEAD');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_slice","buildId":"build_slice"}' };
    const play = 'https://app.example/g/g_blobs?mode=edit&build=build_pr&scenario=endless%2Fwave-3';
    const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN, GH_PLAY: play } });
    expect(run.code).toBe(0);
    const review = JSON.parse(requests.find((r) => r.url.endsWith('/prototype-reviews'))!.body.toString());
    expect(review.media[0]).toEqual({ kind: 'build', ref: 'build_slice', scenario: 'endless/wave-3' });
    expect(ReviewSubmission.safeParse(review).success).toBe(true);
  });

  it('posts fallback content and reports an attention when a merged PR body cannot be read', async () => {
    git(origin, 'switch', '-q', 'main');
    gameCommit('prototype review: none (#42)');
    gameCommit('follow-up (#43)');
    remoteSha = git(origin, 'rev-parse', 'HEAD');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_missing_pr","buildId":"build_missing_pr"}' };
    const run = await publish(['blobs', '--api', api], {
      env: { OGM_INTERNAL_TOKEN: TOKEN, GH_FAIL_PR: '43', GH_NONE_PR: '42' },
    });

    expect(run.code).toBe(0);
    expect(run.err.join('\n')).toContain('could not read PR body');
    const review = requests.find((request) => request.url.endsWith('/prototype-reviews'))!;
    expect(JSON.parse(review.body.toString())).toMatchObject({
      track: 'prototype-publish',
      ticket: 'publish',
      works: [],
      limitations: ['Limitations not stated'],
    });
    expect(ReviewSubmission.safeParse(JSON.parse(review.body.toString())).success).toBe(true);
  });

  it('publishes an inventoried SHA and records its review after the build is available', async () => {
    git(origin, 'switch', '-qc', 'inventory', 'main');
    mkdirSync(join(origin, 'docs', 'blobs'), { recursive: true });
    writeFileSync(join(origin, 'docs', 'blobs', 'decisions.json'), '{"decisions":[]}\n');
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', 'add decision inventory');
    const sha = git(origin, 'rev-parse', 'HEAD');

    const run = await publish(['blobs', '--sha', sha, '--api', api]);

    expect(run.code).toBe(0);
    const upload = requests.find(({ url }) => url.endsWith('/builds'))!;
    const review = requests.find(({ url }) => url.endsWith('/prototype-reviews'))!;
    expect(upload.sha).toBe(sha);
    expect(JSON.parse(review.body.toString())).toMatchObject({ sha });
  });

  it('filters weigh-in ids by the game-local inventory before the root one (#1964)', async () => {
    git(origin, 'switch', '-qc', 'game-inventory', 'main');
    mkdirSync(join(origin, 'games', 'blobs', 'docs'), { recursive: true });
    writeFileSync(
      join(origin, 'games', 'blobs', 'docs', 'decisions.json'),
      JSON.stringify([
        { id: 'enemies-first', status: 'answered', command_id: 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV' },
        { id: 'loot-drop', status: 'answered' },
        { id: 'town-shop', status: 'asked' },
      ]),
    );
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', 'answer in the game-local inventory (#42)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_local","buildId":"build_local"}' };

    const run = await publish(['blobs', '--sha', git(origin, 'rev-parse', 'HEAD'), '--api', api]);

    expect(run.code).toBe(0);
    const review = requests.find(({ url }) => url.endsWith('/prototype-reviews'))!;
    expect(JSON.parse(review.body.toString())).toMatchObject({ decisionIds: ['town-shop'] });
  });

  it('defaults the slug to the game folder it runs in and builds an explicit --sha', async () => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_2","buildId":"build_2"}' };

    const run = await publish(['--sha', staleSha, '--api', api, '--json'], { cwd: join(checkout, 'games', 'blobs') });

    expect(run.code).toBe(0);
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET /internal/operator/games/blobs',
      'POST /internal/operator/games/blobs/builds',
      'POST /internal/operator/games/blobs/builds/build_2/prototype-review-check',
    ]);
    expect(requests[1]!.sha).toBe(staleSha);
    expect(run.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      {
        state: 'done',
        slug: 'blobs',
        gameId: 'g_blobs',
        sha: staleSha,
        buildId: 'build_2',
        jobId: 'j_2',
        play: 'https://play.example/g/g_blobs?build=build_2',
        prototypeReview: { state: 'skipped' },
      },
    ]);
  });

  it('reads the API port from api.env and exits 1 when the API refuses the archive', async () => {
    uploadAnswer = { status: 422, body: '{"error":{"code":"manifest_invalid"}}' };
    const port = new URL(api).port;
    const home = hostHome(`OGM_INTERNAL_TOKEN=${TOKEN}\nOGM_API_PORT="${port}"\n`);

    const run = await publish(['blobs'], { home });

    expect(run.code).toBe(1);
    expect(run.err).toEqual([`not published (${remoteSha}): {"error":{"code":"manifest_invalid"}}`]);
  });

  // #1786: the release gate's refusals were only in the API log; the publish log said auto_publish_failed.
  it('prints each refused file when the release gate blocks the publish', async () => {
    uploadAnswer = {
      status: 422,
      body: JSON.stringify({
        state: 'failed',
        jobId: 'j_9',
        reason: 'auto_publish_failed',
        errors: ['games/blobs/card.png: blobs/card: locked asset file is missing'],
      }),
    };

    const run = await publish(['blobs', '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err).toEqual([
      `not published (${remoteSha}): auto_publish_failed`,
      '  games/blobs/card.png: blobs/card: locked asset file is missing',
    ]);
  });

  // #646: the first upload after a long build failed with "fetch failed" and an immediate rerun published.
  it('sends the upload once more when the connection drops before an answer, and publishes', async () => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_3","buildId":"build_3"}' };
    dropUploads = 1;

    const run = await publish(['blobs', '--api', api]);

    expect(run.err).toEqual([]);
    expect(run.code).toBe(0);
    expect(run.out).toContain(`published games/blobs at ${remoteSha}: build build_3`);
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST', 'POST']);
  });

  it('exits 1 naming the socket error when the upload drops twice, so a publish chain stops', async () => {
    dropUploads = 2;

    const run = await publish(['blobs', '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err).toHaveLength(1);
    expect(run.err[0]).toMatch(
      /^no answer from http:\/\/127\.0\.0\.1:\d+\/internal\/operator\/games\/blobs\/builds: fetch failed \(.+\)$/,
    );
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST', 'GET']);
    expect(readdirSync(join(run.home, '.local', 'state', 'ogm', 'publish'))).toEqual([]);
  });

  it('prints the refused files when the connection drops and the publish failed at the release gate', async () => {
    breakUploads = 1;
    failedReasons = ['games/blobs/card.png: blobs/card: locked asset file is missing'];
    try {
      const run = await publish(['blobs', '--api', api]);

      expect(run.code).toBe(1);
      expect(run.err).toEqual([
        `not published (${remoteSha}): auto_publish_failed`,
        '  games/blobs/card.png: blobs/card: locked asset file is missing',
      ]);
    } finally {
      failedReasons = [];
    }
  });

  it('does not send the upload again when its answer breaks off, as the API has already acted on it', async () => {
    breakUploads = 1;

    const run = await publish(['blobs', '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err).toHaveLength(1);
    expect(run.err[0]).toMatch(
      /^the answer from http:\/\/127\.0\.0\.1:\d+\/internal\/operator\/games\/blobs\/builds broke off \(HTTP 201\): /,
    );
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'GET']);
  });

  it('reports a skipped automatic release without claiming it was published', async () => {
    uploadAnswer = {
      status: 201,
      body: '{"state":"done","jobId":"j_skipped","buildId":"build_skipped","publishResult":"skipped","skipReason":"private"}',
    };
    const run = await publish(['blobs', '--api', api]);
    expect(run.code).toBe(0);
    expect(run.out.join('\n')).toContain('automatic release skipped');
    expect(run.out.join('\n')).not.toContain('published games/');
    expect(requests.some((request) => /\/prototype-reviews$|\/prototype-review-check$/u.test(request.url))).toBe(true);
    expect(readFileSync(join(run.home, '.local/state/ogm/qa/game-publish/build_skipped.play.log'), 'utf8')).toContain(
      'exit=0 qa-game-play',
    );
    uploadAnswer = {
      status: 201,
      body: '{"state":"done","jobId":"j_other","buildId":"build_other","publishResult":"skipped"}',
    };
    const other = await publish(['blobs', '--api', api]);
    expect(other.code).toBe(0);
    expect(requests.some((request) => /\/prototype-reviews$|\/prototype-review-check$/u.test(request.url))).toBe(false);
    expect(existsSync(join(other.home, '.local/state/ogm/qa/game-publish/build_other.play.log'))).toBe(false);
  });

  it('does not send the upload again when it times out, as the API may still be publishing it', async () => {
    const real = globalThis.fetch;
    let uploads = 0;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (init?.method !== 'POST' || !String(input).endsWith('/builds')) return real(input, init);
      uploads += 1;
      return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    });
    try {
      const run = await publish(['blobs', '--api', api]);

      expect(run.code).toBe(1);
      expect(run.err).toEqual([
        expect.stringMatching(/\/internal\/operator\/games\/blobs\/builds: The operation was aborted due to timeout$/),
      ]);
      expect(uploads).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('runs the private build check after recovering a lost publish response', async () => {
    const realFetch = globalThis.fetch;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (init?.method === 'POST' && url.endsWith('/builds'))
        return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      if (url.includes('/builds/j_'))
        return Promise.resolve(
          new Response(
            JSON.stringify({
              state: 'done',
              buildId: 'build_recovered_private',
              publishResult: 'skipped',
              skipReason: 'private',
            }),
            { status: 200 },
          ),
        );
      return realFetch(input, init);
    });
    try {
      const run = await publish(['blobs', '--api', api]);
      expect(run.code).toBe(0);
      expect(
        readFileSync(join(run.home, '.local/state/ogm/qa/game-publish/build_recovered_private.play.log'), 'utf8'),
      ).toContain('exit=0 qa-game-play');
    } finally {
      fetch.mockRestore();
    }
  });

  it('recovers a timed-out upload that finishes after more than 90 seconds', async () => {
    const realFetch = globalThis.fetch;
    const realNow = Date.now;
    let elapsed = 0;
    let uploads = 0;
    let polls = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + elapsed);
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (init?.method === 'POST' && url.endsWith('/builds')) {
        uploads += 1;
        return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      }
      if (url.includes('/builds/j_')) {
        polls += 1;
        elapsed = 92_000;
        return Promise.resolve(
          new Response(
            JSON.stringify(
              polls === 1
                ? { state: 'running' }
                : {
                    state: 'done',
                    buildId: 'build_long',
                    publishResult: 'published',
                  },
            ),
            { status: 200 },
          ),
        );
      }
      return realFetch(input, init);
    });
    try {
      const run = await publish(['blobs', '--api', api]);
      expect(run.code, run.err.join('\n')).toBe(0);
      expect(run.out).toContain(`published games/blobs at ${remoteSha}: build build_long`);
      expect(uploads).toBe(1);
      expect(polls).toBe(2);
    } finally {
      fetch.mockRestore();
      clock.mockRestore();
    }
  });

  it('stops recovery when the timed-out upload is not found', async () => {
    const realFetch = globalThis.fetch;
    let uploads = 0;
    let polls = 0;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (init?.method === 'POST' && url.endsWith('/builds')) {
        uploads += 1;
        return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      }
      if (url.includes('/builds/j_')) {
        polls += 1;
        return Promise.resolve(new Response('', { status: 404 }));
      }
      return realFetch(input, init);
    });
    try {
      const run = await publish(['blobs', '--api', api]);
      expect(run.code).toBe(1);
      expect(uploads).toBe(1);
      expect(polls).toBe(1);
    } finally {
      fetch.mockRestore();
    }
  });

  it('fetches a --sha only origin has, exits 1 with the build output when the build fails, and cleans up', async () => {
    const run = await publish(['blobs', '--sha', brokenSha, '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain("the game's build failed");
    expect(run.err.join('\n')).toContain('vite: cannot resolve ./src/main.ts');
    expect(requests.map((r) => r.method)).toEqual(['GET']);
    expect(readdirSync(join(run.home, '.local', 'state', 'ogm', 'publish'))).toEqual([]);
    expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  // #1548: inside the sandbox node's pipe output arrives empty, and an install failure read "failed in the worktree:"
  // followed by nothing. The message must still say how the command ended and what it printed.
  it('names the exit status and output of a failed sandboxed install whose pipes deliver nothing', async () => {
    const run = await publish(['blobs', '--sha', failingInstallSha, '--api', api]);

    expect(run.code).toBe(1);
    const message = run.err.join('\n');
    expect(message).toContain('pnpm install failed in the worktree');
    expect(message).toContain('ERR_PNPM_EROFS cannot link the project');
    expect(message).toContain('exit status 9, signal none');
    expect(readdirSync(join(run.home, '.local', 'state', 'ogm', 'publish'))).toEqual([]);
  });

  // og#1641: at host load 70-100 the offline install outran a fixed 300 s and failed Blobs publishes. The install
  // must get the configured build budget, so a 1 s budget stops a 3 s install (the fixed 300 s would let it finish).
  it('gives the dependency install the configured build budget, not a fixed one', async () => {
    const run = await publish(['blobs', '--sha', slowInstallSha, '--api', api], {
      env: { OGM_PUBLISH_BUILD_TIMEOUT_MS: '1000' },
    });

    expect(run.code).toBe(1);
    const message = run.err.join('\n');
    expect(message).toContain('pnpm install failed in the worktree');
    expect(message).toContain('signal SIGTERM');
    expect(requests.map((r) => r.method)).toEqual(['GET']);
  });

  it('does not follow a sandboxed command replacing its output with a host credential symlink', async () => {
    const run = await publish(['blobs', '--sha', captureSymlinkSha, '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('exit status 9, signal none');
    expect(run.err.join('\n')).not.toContain(TOKEN);
  });

  // #1548: pnpm links each install into its store's project registry; a read-only registry failed every publish.
  it("creates the host store's project registry so the sandbox can make it writable", async () => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
    const run = await publish(['blobs', '--api', api]);

    expect(run.code, run.err.join('\n')).toBe(0);
    expect(existsSync(join(run.home, '.local', 'share', 'pnpm', 'store', 'v10', 'projects'))).toBe(true);
  });

  describe('game tests that time out on a saturated host (og#1641)', () => {
    const saturated = { OGM_PUBLISH_SATURATED_LOAD_PCT: '0' };

    it('runs only the timed-out files again on one worker with a longer timeout and publishes when they pass', async () => {
      uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
      const run = await publish(['blobs', '--sha', hostTimeoutSha, '--api', api], { env: saturated });

      expect(run.code, run.err.join('\n')).toBe(0);
      expect(run.err.join('\n')).toContain(
        'running tests/slow.test.ts again on one worker with a 300 s default test timeout',
      );
      expect(run.pnpm).toContain('tests workers= files=\n');
      expect(run.pnpm).toContain(
        'tests workers=1 files=--testTimeout=300000 --hookTimeout=300000 tests/slow.test.ts\n',
      );
    });

    it('takes the rerun timeout from OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS (core #2276)', async () => {
      uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
      const run = await publish(['blobs', '--sha', hostTimeoutSha, '--api', api], {
        env: { ...saturated, OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS: '90000' },
      });

      expect(run.code, run.err.join('\n')).toBe(0);
      expect(run.pnpm).toContain('tests workers=1 files=--testTimeout=90000 --hookTimeout=90000 tests/slow.test.ts\n');
    });

    it('refuses a rerun timeout that is not positive', async () => {
      const run = await publish(['blobs', '--sha', hostTimeoutSha, '--api', api], {
        env: { ...saturated, OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS: '0' },
      });

      expect(run.code).toBe(2);
      expect(run.err.join('\n')).toContain('OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS must be positive');
    });

    it("fails a timeout on a quiet host as the game's, without running it again", async () => {
      const run = await publish(['blobs', '--sha', hostTimeoutSha, '--api', api], {
        env: { OGM_PUBLISH_SATURATED_LOAD_PCT: '100000' },
      });

      expect(run.code).toBe(1);
      expect(run.err.join('\n')).toContain("the game's tests failed");
      expect(run.pnpm).not.toContain('workers=1');
    });

    it('reports a second timeout on a saturated host as inconclusive-host, and uploads nothing', async () => {
      const run = await publish(['blobs', '--sha', stuckTimeoutSha, '--api', api], { env: saturated });

      expect(run.code).toBe(1);
      expect(run.err.join('\n')).toContain("inconclusive-host: the game's tests timed out twice");
      expect(requests.map((request) => request.method)).toEqual(['GET']);
    });

    it('reports a rerun that outlasts the test budget on a saturated host as inconclusive-host (core #2276)', async () => {
      const run = await publish(['blobs', '--sha', hangingRerunSha, '--api', api], {
        env: { ...saturated, OGM_PUBLISH_BUILD_TIMEOUT_MS: '3000' },
      });

      expect(run.code).toBe(1);
      expect(run.err.join('\n')).toContain("inconclusive-host: the game's tests timed out twice");
      expect(requests.map((request) => request.method)).toEqual(['GET']);
    });

    it('never runs an assertion failure again, whatever the load', async () => {
      const run = await publish(['blobs', '--sha', assertionSha, '--api', api], { env: saturated });

      expect(run.code).toBe(1);
      expect(run.err.join('\n')).toContain("the game's tests failed");
      expect(run.err.join('\n')).not.toContain('again on one worker');
    });
  });

  it('does not upload when the game tests fail', async () => {
    const run = await publish(['blobs', '--sha', failingTestSha, '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain("the game's tests failed");
    expect(checkRecords).toContainEqual({
      gitSha: failingTestSha,
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'asset references', result: 'passed' },
        { name: 'asset rights and files', result: 'passed' },
        { name: 'dependency install', result: 'passed' },
        { name: 'pnpm run build', result: 'passed' },
        { name: 'production snapshot', result: 'passed' },
        { name: 'pnpm run test', result: 'failed' },
      ],
    });
    expect(requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('tests a gm smoke build and uploads the saved production snapshot', async () => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_smoke","buildId":"build_smoke"}' };
    const run = await publish(['blobs', '--sha', smokeTestSha, '--api', api]);
    expect(run.code).toBe(0);
    expect(run.pnpm).toContain('exec vite build --mode test --base=./');
    expect(run.pnpm.match(/run build/g)).toHaveLength(1);
    expect(checkRecords).toContainEqual(
      expect.objectContaining({
        testArtifactSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        sizes: ['390x844', '1180x820'],
        checks: expect.arrayContaining([
          { name: 'test-mode build', result: 'passed' },
          { name: 'production snapshot', result: 'passed' },
        ]),
      }),
    );
  });

  it('rejects a smoke test that changes its recorded build', async () => {
    const run = await publish(['blobs', '--sha', mutatingSmokeSha, '--api', api]);
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('the game checks changed the test build');
    expect(checkRecords).toContainEqual(
      expect.objectContaining({
        gitSha: mutatingSmokeSha,
        checks: expect.arrayContaining([{ name: 'test build integrity', result: 'failed' }]),
      }),
    );
  });

  it('rejects gm test when it would serve a different build', async () => {
    const run = await publish(['blobs', '--sha', wrongServeSha, '--api', api]);
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('gm test must use the default dist directory');
    expect(checkRecords).toContainEqual(
      expect.objectContaining({
        gitSha: wrongServeSha,
        checks: expect.arrayContaining([{ name: 'test configuration', result: 'failed' }]),
      }),
    );
    expect(requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('does not publish if tests change the production build', async () => {
    const run = await publish(['blobs', '--sha', mutationSha, '--api', api]);
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('game checks changed the production build');
    expect(requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('does not publish if checks change tracked source', async () => {
    const run = await publish(['blobs', '--sha', sourceMutationSha, '--api', api]);
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('game checks changed the source commit or tracked files');
    expect(checkRecords).toContainEqual(
      expect.objectContaining({
        gitSha: sourceMutationSha,
        checks: expect.arrayContaining([{ name: 'source integrity', result: 'failed' }]),
      }),
    );
    expect(requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('does not publish if checks add untracked source', async () => {
    const run = await publish(['blobs', '--sha', untrackedMutationSha, '--api', api]);
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('game checks changed the source commit or tracked files');
    expect(checkRecords).toContainEqual(
      expect.objectContaining({
        gitSha: untrackedMutationSha,
        checks: expect.arrayContaining([{ name: 'source integrity', result: 'failed' }]),
      }),
    );
    expect(requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('reports a timed out build with the configured duration instead of missing dist output', async () => {
    const run = await publish(['blobs', '--sha', slowSha, '--api', api], {
      env: { OGM_PUBLISH_BUILD_TIMEOUT_MS: '1000' },
    });

    expect(run.code).toBe(1);
    // #1548: the timeout message also says how the sandboxed build ended.
    expect(run.err.join('\n')).toMatch(/^the game's build timed out after 1 s:\n[\s\S]*signal SIGTERM$/);
    expect(run.err.join('\n')).not.toContain('no dist/index.html');
    expect(requests.map((r) => r.method)).toEqual(['GET']);
    expect(readdirSync(join(run.home, '.local', 'state', 'ogm', 'publish'))).toEqual([]);
    expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('refuses a nonpositive build timeout before preparing the worktree', async () => {
    const run = await publish(['blobs', '--api', api], { env: { OGM_PUBLISH_BUILD_TIMEOUT_MS: '0' } });

    expect(run.code).toBe(2);
    expect(run.err).toEqual([
      'OGM_PUBLISH_BUILD_TIMEOUT_MS must be positive. Try: set a positive millisecond value in api.env',
    ]);
    expect(run.pnpm).toBe('');
    expect(requests).toEqual([]);
  });

  // #627: the asset list is what ships, so publish refuses code that names an unlisted asset before building it.
  it('exits 1 naming an asset the code uses that assets.lock.json does not list, before building or uploading', async () => {
    const run = await publish(['blobs', '--sha', unlistedSha, '--api', api]);

    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('t1:kenney-mini-dungeon/wall@2.0 (src/main.ts)');
    expect(run.pnpm).toBe('');
    expect(requests.map((r) => r.method)).toEqual(['GET']);
  });

  it('refuses with exit 2 and a next step: no slug outside a game, an unknown game, no token', async () => {
    const outside = await publish(['--api', api]);
    expect(outside.code).toBe(2);
    expect(outside.err[0]).toBe('gm publish needs a game slug outside a game folder. Try: gm publish <slug>');

    const unknown = await publish(['nope', '--api', api]);
    expect(unknown.code).toBe(2);
    expect(unknown.err[0]).toContain('game "nope" is not registered');

    const noToken = await publish(['blobs', '--api', api], { home: hostHome('OGM_API_PORT=1\n') });
    expect(noToken.code).toBe(2);
    expect(noToken.err[0]).toContain('no internal token');
    expect(requests).toEqual([]);
    // OGM_ENV_DIR points at the host's env directory instead of ~/.config/ogm/env.
    const envDir = join(hostHome(), '.config', 'ogm', 'env');
    const fromEnvDir = await publish(['nope', '--api', api], {
      home: hostHome('OGM_API_PORT=1\n'),
      env: { OGM_ENV_DIR: envDir },
    });
    expect(fromEnvDir.err[0]).toContain('game "nope" is not registered');
  });
  it('records no review for an infrastructure-only merged PR', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    writeFileSync(join(origin, 'infra.txt'), 'change');
    git(origin, 'add', 'infra.txt');
    git(origin, 'commit', '-qm', 'infra change (#999)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_infra","buildId":"build_infra"}' };
    const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN, GH_FAIL_PR: '999' } });
    expect(run.code).toBe(0);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(false);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-review-check'))).toBe(true);
  });

  it('does not request a review for a core bump that changes the game directory', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    gameCommit('core bump (#997)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_core","buildId":"build_core"}' };
    const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN, GH_CORE_PR: '997' } });
    expect(run.code).toBe(0);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(false);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-review-check'))).toBe(true);
  });

  it('recognizes the executor core bump used by earlier publishes', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    gameCommit('executor core bump (#994)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_executor","buildId":"build_executor"}' };
    const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN, GH_EXECUTOR_PR: '994' } });
    expect(run.code).toBe(0);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-reviews'))).toBe(false);
    expect(requests.some((entry) => entry.url.endsWith('/prototype-review-check'))).toBe(true);
  });

  it('reports a failure to record the no-review disposition', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    writeFileSync(join(origin, 'infra.txt'), 'another change');
    git(origin, 'add', 'infra.txt');
    git(origin, 'commit', '-qm', 'infra change (#996)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_check","buildId":"build_check"}' };
    dispositionStatus = 503;
    try {
      const run = await publish(['blobs', '--api', api], { env: { OGM_INTERNAL_TOKEN: TOKEN } });
      expect(run.err.join('\n')).toContain('no-review disposition could not be recorded (HTTP 503)');
    } finally {
      dispositionStatus = 200;
    }
  });

  it('reports a failed fallback post alongside the missing review section', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    appendFileSync(join(origin, 'games', 'blobs', 'build.sh'), '\n# change\n');
    git(origin, 'commit', '-qam', 'game change (#998)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_failure","buildId":"build_failure"}' };
    reviewAnswer = { status: 503, body: 'unavailable' };
    try {
      const run = await publish(['blobs', '--api', api, '--json'], {
        env: { OGM_INTERNAL_TOKEN: TOKEN, GH_FAIL_PR: '998' },
      });
      expect(run.err.join('\n')).toContain('could not read PR body');
      expect(run.err.join('\n')).toContain('prototype review posting failed (HTTP 503)');
      expect(run.err.join('\n')).not.toContain('posted the fallback review');
      expect(JSON.parse(run.out.at(-1)!).prototypeReview).toEqual({ state: 'failed' });
    } finally {
      reviewAnswer = { status: 201, body: '{"id":"review-1","round":1,"state":"posted"}' };
    }
  });

  it('reports a successful response without a review round id as failed', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    gameCommit('game change (#995)');
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_no_id","buildId":"build_no_id"}' };
    reviewAnswer = { status: 201, body: '{}' };
    try {
      const run = await publish(['blobs', '--api', api, '--json'], {
        env: { OGM_INTERNAL_TOKEN: TOKEN, GH_FAIL_PR: '995' },
      });
      expect(run.err.join('\n')).toContain('response contained no round id');
      expect(JSON.parse(run.out.at(-1)!).prototypeReview).toEqual({ state: 'failed' });
    } finally {
      reviewAnswer = { status: 201, body: '{"id":"review-1","round":1,"state":"posted"}' };
    }
  });
});

const listedRightsRefusal = 'asset rights prohibit redistribution to this catalogue';

function expectAssetLockRefusal(run: Awaited<ReturnType<typeof publish>>, message = listedRightsRefusal) {
  expect(run.code).toBe(1);
  expect(run.err.join('\n')).toContain(restrictedAsset);
  expect(run.err.join('\n')).toContain(message);
  expect(run.pnpm).toBe('');
  expect(checkRecords).toContainEqual(expect.objectContaining({ checks: [{ name: 'asset lock', result: 'failed' }] }));
}

function expectPublished(run: Awaited<ReturnType<typeof publish>>) {
  expect(run.code, run.err.join('\n')).toBe(0);
  expect(requests).toContainEqual(
    expect.objectContaining({ method: 'POST', url: '/internal/operator/games/blobs/builds' }),
  );
}

it('publishes private assets from a public repository on a private instance', async () => {
  expectAssetLockRefusal(await publishListed(rightsShas.publicLock, 'private'), 'audience public');
  expectAssetLockRefusal(await publishListed(rightsShas.publicEntry, 'private'));
  expectPublished(await publishListed(rightsShas.privateLock, 'private', 'public'));
});
it('refuses private assets on a public instance even from a private repository', async () => {
  expectAssetLockRefusal(await publishListed(rightsShas.privateLock, 'public'));
  expectAssetLockRefusal(await publishListed(rightsShas.privateLock, undefined));
});
it('publishes private host media on a private instance and refuses public host media', async () => {
  expectAssetLockRefusal(await publishListed(rightsShas.publicHost, 'private'));
  expectAssetLockRefusal(await publishListed(rightsShas.publicGameWithPrivateHost, 'private'));
  expectPublished(await publishListed(rightsShas.privateHost, 'private', 'public'));
  const archive = join(tempDir('gm-publish-archive-'), 'upload.tgz');
  writeFileSync(archive, requests.find((request) => request.url === '/internal/operator/games/blobs/builds')!.body);
  for (const file of ['host-media/assets.lock.json', 'loading-assets.json']) {
    const manifest = JSON.parse(execFileSync('tar', ['-xzOf', archive, `./${file}`], { encoding: 'utf8' }));
    expect(manifest.assets[0]).toMatchObject({ id: restrictedAsset, rights: { redistribution: 'none' } });
  }
});

it('confirms a newly landed build after the upload times out', async () => {
  const originalFetch = globalThis.fetch;
  let factsReads = 0;
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).endsWith('/publish-checks')) return originalFetch(input, init);
    if (init?.method === 'POST' && String(input).endsWith('/builds'))
      throw new DOMException('timed out', 'TimeoutError');
    factsReads += 1;
    if (factsReads === 2) return new Response(JSON.stringify({ state: 'queued', buildId: null }), { status: 200 });
    if (factsReads === 3) return new Response(JSON.stringify({ state: 'filed', buildId: null }), { status: 200 });
    if (factsReads === 4)
      return new Response(JSON.stringify({ state: 'done', buildId: 'build_landed' }), {
        status: 200,
      });
    return originalFetch(input, init);
  });
  try {
    const run = await publish(['blobs', '--api', api]);
    expect(run.code).toBe(0);
    expect(run.out.join('\n')).toContain('build build_landed');
  } finally {
    mock.mockRestore();
  }
});

describe('gm publish release check', () => {
  it('does not report a staged build live until the scoped production check passes', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    gameCommit('new game change (#1001)');
    uploadAnswer = {
      status: 201,
      body: '{"state":"done","jobId":"j_hold","buildId":"build_held","publishResult":"pending"}',
    };
    const probe = join(bin, 'release-probe');
    writeFileSync(probe, '#!/bin/sh\nexit 75\n', { mode: 0o755 });
    const pending = await publish(['blobs', '--api', api], { env: { OGM_QA_GAME_PLAY: probe } });
    expect(pending.code).toBe(75);
    expect(pending.out.join(' ')).not.toContain('published');
    expect(requests.some((r) => r.url.endsWith('/release-check'))).toBe(false);
    expect(requests.some((r) => r.url.endsWith('/prototype-review-check'))).toBe(false);
    expect(requests.some((r) => r.url.endsWith('/prototype-reviews'))).toBe(true);

    const passing = await publish(['blobs', '--api', api]);
    expect(passing.code).toBe(0);
    expect(passing.out.join(' ')).toContain('published games/blobs');
    const verdict = requests.find((r) => r.url.endsWith('/release-check'))!;
    expect(JSON.parse(verdict.body.toString())).toEqual({ result: 'passed', designRev: 8 });
  });

  it('reports a failed release even if the upload finishes after background QA rejects it', async () => {
    uploadAnswer = {
      status: 201,
      body: '{"state":"done","jobId":"j_hold","buildId":"build_held","publishResult":"failed"}',
    };
    const run = await publish(['blobs', '--api', api]);
    expect(run.code).toBe(1);
    expect(run.err.join(' ')).toContain('release check failed for blobs build build_held');
    expect(requests.some((r) => r.url.endsWith('/release-check'))).toBe(false);
  });

  it('uses the release verdict to distinguish private skips from superseded builds', async () => {
    git(origin, 'switch', '-q', 'main');
    git(checkout, 'fetch', '-q', 'origin', 'main:refs/remotes/origin/main');
    gameCommit('another game change (#1002)');
    uploadAnswer = {
      status: 201,
      body: '{"state":"done","jobId":"j_hold","buildId":"build_held","publishResult":"pending"}',
    };
    releaseOutcome = { publishResult: 'skipped' };
    try {
      const run = await publish(['blobs', '--api', api]);
      expect(run.code).toBe(0);
      expect(run.out.join(' ')).toContain('automatic release skipped');
      expect(requests.some((r) => r.url.endsWith('/prototype-reviews'))).toBe(false);

      gameCommit('a private game change (#1003)');
      releaseOutcome = { publishResult: 'skipped', skipReason: 'private' };
      const privateSkip = await publish(['blobs', '--api', api]);
      expect(privateSkip.code).toBe(0);
      expect(requests.some((r) => r.url.endsWith('/prototype-reviews'))).toBe(true);
    } finally {
      releaseOutcome = { publishResult: 'published' };
    }
  });
});

// #4207: the operator's OGM_PUBLISH_REMOTE_TESTS replaces only the local test run, for exactly this commit.
describe('gm publish with tests on another machine', () => {
  const remote = (exit: number, extra: Record<string, string> = {}) => {
    const dir = tempDir('gm-publish-remote-');
    const cmd = join(dir, 'suite');
    writeFileSync(cmd, `#!/bin/sh\necho "$1 $2" > ${dir}/args\necho "exit=${exit} \${OTHER_SHA:-$1}"\nexit ${exit}\n`);
    chmodSync(cmd, 0o755);
    const env = { OGM_PUBLISH_REMOTE_TESTS: cmd, OGM_PUBLISH_REMOTE_TESTS_LABEL: 'fast box', ...extra };
    return { env, args: () => readFileSync(join(dir, 'args'), 'utf8') };
  };
  const checkNames = () => checkRecords.flatMap((record) => (record as { checks: { name: string }[] }).checks);

  it('takes a pass for this commit, skips only its own test run and records where the tests ran', async () => {
    uploadAnswer = { status: 201, body: '{"state":"done","jobId":"j_publish","buildId":"build_publish"}' };
    const suite = remote(0);
    const run = await publish(['blobs', '--sha', failingTestSha, '--api', api], { env: suite.env });

    expect(run.code, run.err.join('\n')).toBe(0);
    expect(suite.args()).toBe(`${failingTestSha} games/blobs\n`);
    expect(run.pnpm).toContain('gamebuilder run build');
    expect(run.pnpm).not.toContain('gametest run test');
    expect(checkNames()).toContainEqual({ name: 'pnpm run test on fast box', result: 'passed' });
    expect(checkNames()).toContainEqual({ name: 'source integrity', result: 'passed' });
  });

  it('fails the publish on a failure for this commit without testing again here', async () => {
    const run = await publish(['blobs', '--sha', failingTestSha, '--api', api], { env: remote(1).env });

    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain("the game's tests failed on fast box");
    expect(run.pnpm).not.toContain('gametest run test');
    expect(checkNames()).toContainEqual({ name: 'pnpm run test on fast box', result: 'failed' });
    expect(requests.map((request) => request.method)).toEqual(['GET']);
  });

  it('tests here when the answer names another commit', async () => {
    const run = await publish(['blobs', '--sha', failingTestSha, '--api', api], {
      env: remote(0, { OTHER_SHA: 'b'.repeat(40) }).env,
    });

    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain('no test result from fast box');
    expect(run.pnpm).toContain('gametest run test');
    expect(run.err.join('\n')).toContain("the game's tests failed:");
  });
});
