import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env as processEnv } from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPreviewServer } from '../../../apps/web/tools/preview-server.mjs';

const PLAYERS = 'a'.repeat(40);
const SAME = 'b'.repeat(40);
const SLOWER = 'c'.repeat(40);
const script = new URL('../../../ops/bin/ogm-qa-phone-performance.ts', import.meta.url).pathname;
const servers: Server[] = [];
const scratch = mkdtempSync(join(tmpdir(), 'phone-compare-'));
const state = join(scratch, 'preview');
let env: NodeJS.ProcessEnv;
let published = PLAYERS;

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

/** One page for the list and the game, as in the app. The game of a slower build waits for 400 kB more. */
function build(commit: string) {
  const dir = join(state, `build.${commit.slice(0, 12)}.kept`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ogm-build.json'), JSON.stringify({ sha: commit }));
  writeFileSync(
    join(dir, 'index.html'),
    `<body><script>
      if (location.pathname === '/all') document.body.innerHTML = '<div data-game-id="blobs"><button>Blobs</button></div>';
      else {
        document.body.innerHTML = '<div class="game-frame"><iframe src="/frame.html"></iframe></div>';
        const channel = new MessageChannel(); channel.port1.onmessage = () => {};
        document.querySelector('iframe').onload = () => channel.port2.postMessage({ t: 'load.frame' });
      }
    </script>`,
  );
  writeFileSync(
    join(dir, 'frame.html'),
    `${commit === SLOWER ? '<script src="/more.js"></script>' : ''}<button id="step">Play</button><script>
      const names = ['Endless', 'Blobs', 'Ready', 'Playing']; let n = 0;
      document.querySelector('#step').onclick = (event) => { event.target.textContent = names[n++]; };
    </script>`,
  );
  if (commit === SLOWER) writeFileSync(join(dir, 'more.js'), `/*${randomBytes(300_000).toString('base64')}*/`);
  return dir;
}

beforeAll(async () => {
  for (const commit of [PLAYERS, SAME, SLOWER]) build(commit);
  const api = await listen(
    createServer((req, res) => res.writeHead(req.url?.startsWith('/api/v1/web-shell/') ? 204 : 404).end()),
  );
  const publicApp = await listen(createServer((_, res) => res.end(JSON.stringify({ sha: published }))));
  writeFileSync(join(scratch, 'api.env'), `OGM_DATA_DIR=${scratch}\n`);
  writeFileSync(join(scratch, 'web.env'), `OGM_PUBLIC_APP_ORIGIN=http://localhost:${publicApp}\n`);
  writeFileSync(join(scratch, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=qa\nOGM_QA_SESSION_COOKIE=fixture-secret\n');
  const database = new DatabaseSync(join(scratch, 'ogm.sqlite3'));
  database.exec(`create table games (id, slug, delisted_at, release_state);
    insert into games values ('blobs', 'blobs', null, 'released')`);
  database.close();
  env = { ...processEnv, OGM_ENV_DIR: scratch, OGM_QA_ROOT: join(scratch, 'qa'), OGM_TEST_API: String(api) };
});
afterAll(() => servers.forEach((server) => server.close()));

/** The check as the deploy hook runs it, while the preview serves `commit`. */
async function check(commit: string, name = commit.slice(0, 4)) {
  const current = join(state, `current-${name}`);
  symlinkSync(build(commit), current);
  const port = await listen(createPreviewServer({ dir: current, api: `http://127.0.0.1:${env.OGM_TEST_API}` }));
  return new Promise<{ code: number; out: string; err: string }>((resolve) =>
    execFile(
      process.execPath,
      [script],
      { env: { ...env, OGM_QA_APP_ORIGIN: `http://127.0.0.1:${port}` } },
      (error, out, err) => resolve({ code: error ? Number(error.code) : 0, out, err }),
    ),
  );
}

it('passes a version as fast as the one players have', async () => {
  const { code, out } = await check(SAME);
  expect(JSON.parse(out)).toMatchObject({ players: PLAYERS, next: SAME, failures: [], incomplete: false });
  expect(code).toBe(0);
}, 240_000);

it('fails a version whose game loads slower, and names the number', async () => {
  const { code, out } = await check(SLOWER);
  expect(JSON.parse(out).failures).toEqual([
    expect.stringMatching(/^Blobs, first load: \d+ ms, \d+ ms in the version/u),
  ]);
  expect(code).toBe(1);
}, 240_000);

it('has nothing to compare when players have this version, or the preview has no build of theirs', async () => {
  published = SAME;
  expect(await check(SAME, 'again')).toMatchObject({
    code: 3,
    out: 'nothing to compare: players already have this version\n',
  });
  published = 'd'.repeat(40);
  const missing = 'nothing to compare: the preview has no build of dddddddddddd, the version players have\n';
  expect(await check(PLAYERS)).toMatchObject({ code: 3, out: missing });
}, 60_000);
