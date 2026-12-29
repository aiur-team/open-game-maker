#!/usr/bin/env node
// Run only on copied data, never on a live API. Snapshots contain sensitive data.
import { randomBytes, createHash } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import net from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { cp, mkdir, readdir, readFile, writeFile, realpath, stat, chmod, utimes } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, '../../..');
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const match = /^--(database|assets|archive|game|output|load-minutes|reload-minutes|card-touch-minutes|assets-mode|max-old-space-size)=(.+)$/.exec(arg);
    if (!match) throw new Error(`Unknown argument: ${arg}`);
    return [match[1], match[2]];
  }),
);
for (const key of ['database', 'assets', 'archive', 'game', 'output']) {
  if (!args[key]) throw new Error(`Missing --${key}=VALUE`);
}
const loadMinutes = Number(args['load-minutes'] ?? 0);
if (!Number.isFinite(loadMinutes) || loadMinutes < 0) throw new Error('--load-minutes must be a non-negative number');
const reloadMinutes = Number(args['reload-minutes'] ?? 0);
if (!Number.isFinite(reloadMinutes) || reloadMinutes < 0) throw new Error('--reload-minutes must be a non-negative number');
const cardTouchMinutes = Number(args['card-touch-minutes'] ?? 0);
if (!Number.isFinite(cardTouchMinutes) || cardTouchMinutes < 0)
  throw new Error('--card-touch-minutes must be a non-negative number');
// The production API uses --max-old-space-size=6144 to hold the catalogue above V8's default limit.
const maxOldSpace = args['max-old-space-size'];
if (maxOldSpace !== undefined && !/^[1-9][0-9]*$/.test(maxOldSpace))
  throw new Error('--max-old-space-size must be a whole number of MB');
const assetsMode = args['assets-mode'] ?? 'copy';
if (!['copy', 'live'].includes(assetsMode)) throw new Error('--assets-mode must be copy or live');
// Live mode reads the library in place under the read-only root, so nothing may write to it.
if (assetsMode === 'live' && (reloadMinutes > 0 || cardTouchMinutes > 0))
  throw new Error('--assets-mode=live cannot be combined with --reload-minutes or --card-touch-minutes');
const [database, assets, archive] = await Promise.all(
  ['database', 'assets', 'archive'].map((key) => realpath(args[key])),
);
const output = join(await realpath(dirname(resolve(args.output))), resolve(args.output).split(sep).at(-1));
for (const source of [database, assets, archive]) {
  if (output === source || output.startsWith(`${source}${sep}`) || source.startsWith(`${output}${sep}`)) {
    throw new Error('Output and inputs must not overlap');
  }
}
// Require a new output directory so old snapshots cannot be confused with this run.
await mkdir(output, { mode: 0o700 });
const dirs = Object.fromEntries(['data', 'assets', 'games', 'blobs', 'home'].map((key) => [key, join(output, key)]));
if (assetsMode === 'live') {
  dirs.assets = assets;
  // The API rewrites its card index and search snapshot under assets/index; an
  // overlay keeps those writes in the output directory and the library unchanged.
  await Promise.all(['assets-rw', 'assets-work'].map((dir) => mkdir(join(output, dir), { mode: 0o700 })));
}
await Promise.all(
  Object.entries(dirs)
    .filter(([key]) => key !== 'assets')
    .map(([, dir]) => mkdir(dir, { mode: 0o700 })),
);
// A SQLite online backup, not a live DB plus an uncheckpointed WAL, is required.
for (const suffix of ['-wal', '-shm']) {
  if (
    await stat(`${database}${suffix}`).then(
      () => true,
      (error) => (error.code === 'ENOENT' ? false : Promise.reject(error)),
    )
  ) {
    throw new Error('Database has WAL/SHM files; supply a standalone SQLite backup');
  }
}
await cp(database, join(dirs.data, 'ogm.sqlite3'));
await chmod(join(dirs.data, 'ogm.sqlite3'), 0o600);
// The load phase signs in as the replay game's owner with a new session that
// exists only in the scratch copy; no production session token is used.
const sessionToken = randomBytes(32).toString('hex');
const loadTargets = { games: [], builds: [] };
if (loadMinutes > 0) {
  const db = new DatabaseSync(join(dirs.data, 'ogm.sqlite3'));
  try {
    const owner = db.prepare('SELECT owner_id AS id FROM games WHERE slug = ?').get(args.game);
    if (!owner?.id) throw new Error('Replay game has no owner to sign in as');
    const now = Date.now();
    db.prepare(
      'INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(randomBytes(16).toString('hex'), now + 86400000, sessionToken, now, now, owner.id);
    loadTargets.games = db.prepare('SELECT id FROM games').all().map((row) => row.id);
    loadTargets.builds = db
      .prepare("SELECT b.game_id AS gameId, b.id AS buildId FROM builds b JOIN games g ON g.id = b.game_id WHERE b.status = 'tested' AND b.artifact = 'present' AND g.owner_id = ? ORDER BY b.rowid DESC LIMIT 20")
      .all(owner.id)
      .filter(({ gameId, buildId }) => /^[A-Za-z0-9_-]+$/.test(gameId) && /^[A-Za-z0-9_-]+$/.test(buildId));
  } finally {
    db.close();
  }
}
// The isolated replay has no production game files. The access-only workload
// needs complete-build markers to exercise authorization rather than 404s.
for (const { gameId, buildId } of loadTargets.builds) {
  const build = join(dirs.games, gameId, buildId);
  await mkdir(build, { recursive: true, mode: 0o700 });
  await writeFile(join(build, '.complete'), '');
}
const run = promisify(execFile);
if (assetsMode === 'copy') {
  const { stdout: symlink } = await run('find', [assets, '-type', 'l', '-print', '-quit']);
  if (symlink) throw new Error('Asset copies must not contain symlinks');
  // cp -a copies a production-sized tree far faster than a serial fs.cp and keeps
  // mtimes, so the copied card index is not seen as stale and rebuilt.
  await run('cp', ['-a', '--reflink=auto', '--no-target-directory', assets, dirs.assets], {
    maxBuffer: 16 * 1024 * 1024,
  });
}
const setupAbort = new AbortController();
const checkSetupMemory = async () => {
  const memory = await readFile('/proc/meminfo', 'utf8');
  const available = Number(/^MemAvailable:\s+(\d+)/m.exec(memory)?.[1] ?? 0);
  if (available < 8388608) throw new Error('Host available memory fell below 8 GiB');
};
await checkSetupMemory();
const setupGuard = setInterval(() => {
  void checkSetupMemory().catch(() => setupAbort.abort());
}, 2000);
let body;
try {
  body = await readFile(archive, { signal: setupAbort.signal });
  await checkSetupMemory();
} finally {
  clearInterval(setupGuard);
}
const secret = randomBytes(32).toString('hex');
const commit = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, sha: 'a'.repeat(40) }));
  });
});
process.chdir(output);
const commitSocket = 'commit.sock';
await new Promise((done, reject) => commit.listen(commitSocket, done).once('error', reject));
const port = async () => {
  const server = createServer();
  await new Promise((done, reject) => server.listen(0, '127.0.0.1', done).once('error', reject));
  const value = server.address().port;
  await new Promise((done) => server.close(done));
  return value;
};
const apiPort = await port();
let publicPort = await port();
while (publicPort === apiPort) publicPort = await port();
let commitPort = await port();
while ([apiPort, publicPort].includes(commitPort)) commitPort = await port();
const env = {
  PATH: process.env.PATH,
  HOME: dirs.home,
  TMPDIR: output,
  OGM_API_PORT: String(apiPort),
  OGM_PUBLIC_API_PORT: String(publicPort),
  OGM_DATA_DIR: dirs.data,
  OGM_GAMES_ROOT: dirs.games,
  OGM_BLOB_ROOT: dirs.blobs,
  OGM_ASSETS_ROOT: dirs.assets,
  OGM_GAMES_ORIGIN: 'http://127.0.0.1:1',
  OGM_PUBLIC_ORIGIN: 'http://127.0.0.1:1',
  OGM_APP_ORIGIN: 'http://127.0.0.1:1',
  OGM_ROOMS_INTERNAL_URL: 'http://127.0.0.1:1',
  OGM_COMMIT_INTERNAL_URL: `http://127.0.0.1:${commitPort}`,
  OGM_INTERNAL_TOKEN: secret,
  OGM_ARTIFACT_PROOF_SECRET: secret,
  OGM_JOB_TOKEN_SECRET: secret,
  OGM_BLOB_SIGNING_KEY: secret,
  OGM_ROOMS_INTERNAL_SECRET: secret,
  OGM_WS_TOKEN_SECRET: secret,
  OGM_COMMIT_SERVICE_TOKEN: secret,
  OGM_SESSION_SECRET: secret,
  OGM_INSTANCE_REPO: 'fixture/games',
  OGM_BUILDER_BOT_TOKEN: secret,
  OGM_BUILDER_BOT_LOGIN: 'fixture',
  OGM_INTAKE_GITHUB_TOKEN: secret,
  OGM_INTAKE_BOT_LOGIN: 'fixture',
  OGM_INTAKE_SWEEP_SECONDS: '86400',
  OGM_VAPID_KEY_FILE: join(dirs.home, 'vapid.json'),
  OGM_VAPID_SUBJECT: 'mailto:fixture@example.test',
  OGM_FAL_LEDGER: join(dirs.home, 'fal.json'),
  OGM_NETLIFY_DEPLOY_LOG: join(dirs.home, 'deploy.log'),
  OGM_VOICE_ENV_FILE: join(dirs.home, 'voice.env'),
  OGM_OPENROUTER_ENV_FILE: join(dirs.home, 'openrouter.env'),
};
await writeFile(
  'replay-config.json',
  JSON.stringify({
    root,
    output,
    sockets: { [apiPort]: 'api.sock', [publicPort]: 'public.sock', [commitPort]: commitSocket },
  }),
  { mode: 0o600 },
);
const log = await import('node:fs').then(({ openSync }) => openSync(join(output, 'api.log'), 'wx', 0o600));
const child = spawn(
  'bwrap',
  [
    '--die-with-parent',
    '--ro-bind',
    '/',
    '/',
    '--bind',
    output,
    output,
    ...(assetsMode === 'live'
      ? ['--overlay-src', assets, '--overlay', join(output, 'assets-rw'), join(output, 'assets-work'), assets]
      : []),
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--unshare-net',
    '--chdir',
    output,
    '--',
    process.execPath,
    ...(maxOldSpace ? [`--max-old-space-size=${maxOldSpace}`] : []),
    '--import',
    join(scriptDir, 'heap-profile-preload.mjs'),
    join(root, 'services/api/dist/main.js'),
  ],
  { cwd: output, env, stdio: ['ignore', log, log] },
);
let aborted;
let exited = false;
const childDone = new Promise((done) => {
  child.once('error', (error) => {
    aborted = error;
    exited = true;
    done();
  });
  child.once('exit', () => {
    exited = true;
    done();
  });
});
const timer = setInterval(async () => {
  try {
    const memory = await readFile('/proc/meminfo', 'utf8');
    const available = Number(/^MemAvailable:\s+(\d+)/m.exec(memory)?.[1]);
    if (!available || available < 8388608) {
      aborted = new Error('Host available memory fell below 8 GiB');
      child.kill('SIGTERM');
    }
  } catch (error) {
    aborted = error;
    child.kill('SIGTERM');
  }
}, 2000);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function request(path, options = {}) {
  return new Promise((done, reject) => {
    const req = httpRequest(
      {
        socketPath: 'api.sock',
        path,
        method: options.method ?? 'GET',
        headers: options.headers,
        signal: options.signal ?? AbortSignal.timeout(30000),
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const body = Buffer.concat(chunks);
          done({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            json: async () => JSON.parse(body),
            arrayBuffer: async () => body,
          });
        });
      },
    );
    req.once('error', reject);
    req.end(options.body);
  });
}
let captures = 0;
let publishError;
// Production's request mix, weighted from the API access log: artifact
// authorization, account and notification polls, the games list and each
// game's saves, previews, review rounds, workers and branches, catalogue
// pages, health, and short-lived notification streams.
async function load(minutes) {
  const auth = { authorization: `Bearer ${sessionToken}` };
  const internal = { 'x-ogm-internal': secret };
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const game = () => encodeURIComponent(pick(loadTargets.games));
  const json = { ...auth, 'content-type': 'application/json' };
  const mix = [
    [22, () => ({ method: 'POST', path: '/api/v1/artifacts/authorize', headers: json, body: JSON.stringify({ blob: `${randomBytes(32).toString('hex')}.webp` }) })],
    [9, () => ({ path: '/api/v1/me', headers: auth })],
    [7, () => ({ path: '/api/v1/notifications', headers: auth })],
    [3, () => ({ path: '/api/v1/notifications/stream', headers: auth, stream: true })],
    [3, () => ({ path: '/api/v1/games', headers: auth })],
    [2, () => ({ path: `/api/v1/games/${game()}/saves`, headers: auth })],
    [2, () => ({ path: `/api/v1/games/${game()}/previews`, headers: auth })],
    [2, () => ({ path: `/api/v1/games/${game()}/review-rounds`, headers: auth })],
    [2, () => ({ path: '/api/v1/jobs', headers: auth })],
    [1, () => ({ path: `/api/v1/games/${game()}`, headers: auth })],
    [1, () => ({ path: `/api/v1/games/${game()}/workers`, headers: auth })],
    [1, () => ({ path: `/api/v1/games/${game()}/branches`, headers: auth })],
    [1, () => ({ path: `/api/v1/games/${game()}/branches/main/design`, headers: auth })],
    [1, () => ({ path: `/api/v1/games/${game()}/published`, headers: auth })],
    [1, () => ({ path: '/api/v1/me/executor/thread/messages', headers: auth })],
    [1, () => ({ path: '/api/v1/me/commands', headers: auth })],
    [1, () => ({ path: '/api/v1/budget/status', headers: auth })],
    [1, () => ({ path: '/auth/get-session', headers: auth })],
    [1, () => ({ path: '/internal/games/active-repos', headers: internal })],
    [1, () => ({ path: '/api/catalog/assets?limit=50', headers: auth })],
    [1, () => ({ path: '/healthz' })],
    ...(loadTargets.builds.length
      ? [[1, () => ({ method: 'POST', path: '/api/v1/artifacts/access', headers: json, body: JSON.stringify(pick(loadTargets.builds)) })]]
      : []),
  ];
  const total = mix.reduce((sum, [weight]) => sum + weight, 0);
  const next = () => {
    let at = Math.random() * total;
    for (const [weight, make] of mix) if ((at -= weight) < 0) return make();
    return mix[0][1]();
  };
  const end = Date.now() + minutes * 60000;
  const counts = {};
  // Production's library changes under the running API (intake, card refreshes,
  // index rebuilds); a new catalog.json mtime makes the API rebuild its projection.
  const reloads = reloadMinutes > 0
    ? setInterval(() => {
        const now = new Date();
        void utimes(join(dirs.assets, 'catalog.json'), now, now).then(() => {
          counts['catalog reload'] = (counts['catalog reload'] ?? 0) + 1;
        });
      }, reloadMinutes * 60000)
    : undefined;
  // A card edit (intake, tagging) changes the card fingerprint, so the API
  // rebuilds and rewrites its card index as production does.
  const packs = cardTouchMinutes > 0 ? (await readdir(join(dirs.assets, 'packs'))).sort() : [];
  let touched = 0;
  const cardTouches = cardTouchMinutes > 0
    ? setInterval(() => {
        const now = new Date();
        const card = join(dirs.assets, 'packs', packs[touched++ % packs.length], 'collection.card.json');
        void utimes(card, now, now).then(
          () => (counts['card touch'] = (counts['card touch'] ?? 0) + 1),
          () => (counts['card touch error'] = (counts['card touch error'] ?? 0) + 1),
        );
      }, cardTouchMinutes * 60000)
    : undefined;
  const worker = async () => {
    while (Date.now() < end) {
      if (aborted || exited) throw aborted ?? new Error('API exited during load');
      const { stream, ...options } = next();
      const key = `${options.method ?? 'GET'} ${options.path.split('?')[0]}`;
      try {
        const response = await request(options.path, stream ? { ...options, signal: AbortSignal.timeout(3000) } : options);
        await response.arrayBuffer();
        counts[`${key} ${response.status}`] = (counts[`${key} ${response.status}`] ?? 0) + 1;
      } catch {
        counts[`${key} ${stream ? 'closed' : 'error'}`] = (counts[`${key} ${stream ? 'closed' : 'error'}`] ?? 0) + 1;
      }
      await wait(150);
    }
  };
  // Four workers pacing 150 ms between requests give roughly production's request rate.
  await Promise.all(Array.from({ length: 4 }, worker)).finally(() => {
    clearInterval(reloads);
    clearInterval(cardTouches);
  });
  await writeFile(join(output, 'load-counts.json'), `${JSON.stringify(counts, null, 2)}\n`, { mode: 0o600 });
}
async function capture(number) {
  if (aborted || exited) throw aborted ?? new Error('API exited before capture');
  const result = await new Promise((done, reject) => {
    const socket = net.createConnection({ path: 'snapshot.sock' });
    let response = '';
    socket.setTimeout(1800000, () => socket.destroy(new Error('Capture timed out')));
    socket.on('data', (chunk) => {
      response += chunk;
    });
    socket.once('error', reject);
    socket.once('end', () => done(response));
    socket.once('close', () => done(response));
  });
  if (result !== 'ok') throw new Error('Heap capture failed');
  captures = number;
  const rows = await readFile(join(output, 'measurements.jsonl'), 'utf8');
  if (rows.trim().split('\n').filter(Boolean).length !== number) throw new Error('Heap measurement missing');
}

try {
  // A cold production-sized catalogue took 44 minutes to warm up on the host.
  let ready = false;
  for (let i = 0; i < 2400; i++) {
    if (aborted || exited) throw aborted ?? new Error('API exited during startup');
    try {
      const response = await request('/api/catalog/assets?limit=1');
      await response.arrayBuffer();
      if (
        response.status === 401 &&
        (await stat(join(output, 'catalog-ready')).then(
          () => true,
          () => false,
        ))
      ) {
        ready = true;
        break;
      }
    } catch {}
    await wait(3000);
  }
  if (!ready) throw new Error('Catalog did not warm up');
  await wait(60000);
  await capture(1);
  if (loadMinutes > 0) {
    await load(loadMinutes);
    await capture(2);
  }
  // The copied database references previous build files that are intentionally
  // not copied. Treat this as the first build on the selected scratch branch.
  const db = new DatabaseSync(join(dirs.data, 'ogm.sqlite3'));
  try {
    const result = db
      .prepare(
        "UPDATE branches SET latest_build_id = NULL WHERE name = 'main' AND game_id = (SELECT id FROM games WHERE slug = ?)",
      )
      .run(args.game);
    if (result.changes !== 1) throw new Error('Expected exactly one main branch for the replay game');
  } finally {
    db.close();
  }
  const sha = 'e'.repeat(40);
  const headers = { 'x-ogm-internal': secret };
  const check = await request(`/internal/operator/games/${encodeURIComponent(args.game)}/publish-checks`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      gitSha: sha,
      artifactSha256: createHash('sha256').update(body).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'pnpm run build', result: 'passed' },
        { name: 'pnpm run test', result: 'passed' },
      ],
    }),
  });
  if (!check.ok) throw new Error(`Synthetic check failed: ${check.status}`);
  const { id } = await check.json();
  const publish = await request(`/internal/operator/games/${encodeURIComponent(args.game)}/builds`, {
    method: 'POST',
    headers: { ...headers, 'x-gm-sha': sha, 'x-gm-check-id': id, 'content-type': 'application/gzip' },
    body,
    signal: AbortSignal.timeout(600000),
  });
  const result = await publish.json();
  // 'skipped' means the build was stored and switched to but not released (the game is not listed);
  // the publish path under test still ran. Earlier captures are still summarised when the publish
  // fails; the run exits non-zero afterwards.
  if (!publish.ok || !['published', 'skipped'].includes(result.publishResult))
    publishError = new Error(
      `Isolated publish failed: ${publish.status} ${result.publishResult ?? result.error?.code ?? 'unknown'}`,
    );
  else {
    await wait(15000);
    await capture(captures + 1);
  }
} finally {
  clearInterval(timer);
  child.kill('SIGTERM');
  await childDone;
  commit.closeAllConnections();
  await new Promise((done) => commit.close(done));
}
for (let number = 1; number <= captures; number++) {
  const analysis = spawn(
    'bwrap',
    [
      '--die-with-parent',
      '--ro-bind',
      '/',
      '/',
      '--bind',
      output,
      output,
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--unshare-net',
      '--chdir',
      output,
      '--',
      process.execPath,
      join(scriptDir, 'heap-profile-summary.mjs'),
      join(output, `heap-${number}.heapprofile`),
      join(output, `retainers-${number}.json`),
    ],
    { cwd: output, env: { PATH: process.env.PATH, HOME: dirs.home, TMPDIR: output }, stdio: 'inherit' },
  );
  const guard = setInterval(async () => {
    const memory = await readFile('/proc/meminfo', 'utf8').catch(() => '');
    if (Number(/^MemAvailable:\s+(\d+)/m.exec(memory)?.[1] ?? 0) < 8388608) analysis.kill('SIGTERM');
  }, 2000);
  const code = await new Promise((done, reject) => {
    analysis.once('error', reject);
    analysis.once('exit', done);
  }).finally(() => clearInterval(guard));
  if (code !== 0) throw new Error(`Retainer analysis ${number} failed (${code})`);
}
console.log(`Heap measurements and private profiles written to ${output}`);
if (publishError) throw publishError;
