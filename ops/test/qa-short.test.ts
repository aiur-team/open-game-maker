// The short check (#4132) against a stand-in app: a real browser and real requests; only the online match is a stand-in.
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { Blocked, Fault } from '../bin/blobs-online-report.ts';
import { answer, releasedGames, saveAndReadBack, settle, tooSlow } from '../bin/qa-short-steps.ts';

const sha = 'a'.repeat(40);
const scratch = mkdtempSync(join(tmpdir(), 'ogm-qa-short-'));
const env = join(scratch, 'env');
const room = join(scratch, 'room');
const cookie = { name: 's', value: 'maker-secret' };
const released = { visibility: 'listed', releaseState: 'released', delistedAt: null };
const GAMES = [
  { id: 'g_one', slug: 'one', title: 'Game One', ...released },
  { id: 'g_two', slug: 'two', title: 'Game Two', ...released },
  { id: 'g_soon', slug: 'soon', title: 'Soon', ...released, releaseState: 'coming_soon' },
  { id: 'g_hidden', slug: 'hidden', title: 'Hidden', ...released, visibility: 'private' },
  { id: 'g_gone', slug: 'gone', title: 'Gone', ...released, delistedAt: '2026-01-01T00:00:00Z' },
  { id: 'g_qa', slug: 'qa-game', title: 'QA', ...released },
];

/** What is wrong with the stand-in app, by name; empty for nothing. */
let fault = '';
let opened: string[] = [];
let head = 0;
let stored: Buffer | undefined;

const body = async (request: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts);
};
/** The ids that the real API takes (StableIdSchema in packages/contracts). */
const stable = (value: unknown) => /^(?:[a-z][a-z0-9]*_)?[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(String(value));
const page = (html: string) => ({ type: 'text/html', text: `<!doctype html><link rel="icon" href="data:,">${html}` });
const data = (value: unknown, status = 200) => ({ type: 'application/json', text: JSON.stringify(value), status });

async function reply(request: IncomingMessage): Promise<{ type: string; text: string | Buffer; status?: number }> {
  const { pathname } = new URL(request.url!, 'http://app');
  const account = /s=(maker|player)-secret/u.exec(request.headers.cookie ?? '')?.[1];
  if (pathname === '/ogm-build.json') return data({ sha });
  if (pathname === '/auth/providers') return data({});
  if (pathname === '/signin') return page('<h1>Sign in</h1><script>fetch("/auth/providers")</script>');
  if (pathname === '/all') return page('<div class="games-screen">Games</div><script>fetch("/api/v1/games")</script>');
  if (pathname.startsWith('/g/')) {
    opened.push(pathname.slice(3));
    const state = fault === 'game-error' && pathname === '/g/g_two' ? 'error' : 'ready';
    return page(`<script>window.__ogmHost = { game: { bridgeState: '${state}', firstFrame: true } }</script>`);
  }
  if (!account || fault === 'refused') return data({ error: 'unauthorized' }, 401);
  if (pathname === '/api/v1/me') return data({ user: { id: account } });
  if (pathname === '/api/v1/games') return data({ games: GAMES });
  if (pathname === '/api/v1/games/g_own/saves')
    return data({ slots: head ? [{ slotId: '3', headRevision: head }] : [] });
  if (pathname === '/api/v1/games/g_own/saves/lease') {
    const { deviceId, tabId } = JSON.parse(String(await body(request)));
    if (!stable(deviceId) || !stable(tabId)) return data({ error: 'invalid_request' }, 400);
    return fault === 'save-held' ? data({ heldBy: 'other' }, 409) : data({ expiresAt: 'later' });
  }
  if (pathname === '/api/v1/games/g_own/saves/3' && request.method === 'PUT') {
    if (fault === 'save-refused') return data({ error: 'broken' }, 500);
    const [device, sequence] = String(request.headers['idempotency-key']).split(':');
    if (!stable(device) || !/^\d+$/u.test(sequence ?? '') || !stable(request.headers['x-save-build']))
      return data({ error: 'invalid_save' }, 422);
    if (Number(request.headers['if-match']) !== head) return data({ headRevision: head }, 409);
    stored = gunzipSync(await body(request));
    head += 1;
    return data({ revision: head });
  }
  if (pathname === '/api/v1/games/g_own/saves/3')
    return { type: 'application/octet-stream', text: fault === 'save-lost' ? 'older save' : stored! };
  return data({ error: 'not_found' }, 404);
}

const server = createServer((request, response) => {
  void reply(request).then(({ type, text, status = 200 }) =>
    response.writeHead(status, { 'content-type': type }).end(text),
  );
});
let app = '';

const roomSays = (code: number, line: string) => {
  writeFileSync(room, `#!/bin/sh\necho "$*" > '${scratch}/room-args'\necho '${line}'\nexit ${code}\n`);
  chmodSync(room, 0o755);
};

before(async () => {
  mkdirSync(env);
  for (const role of ['maker', 'player'])
    writeFileSync(
      join(env, `qa-health-${role}.env`),
      `OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=${role}-secret\nOGM_QA_SESSION_EXPIRES=2999-01-01T00:00:00Z\n`,
    );
  writeFileSync(join(env, 'qa.env'), 'OGM_QA_GAME_ID=g_own\n');
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  app = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});
beforeEach(() => {
  [fault, opened, head, stored] = ['', [], 0, undefined];
  roomSays(0, 'blobs-online: all 3 steps passed');
});

/** Run the command. This machine counts as fast enough unless a test says otherwise. */
async function run(args: string[] = [], over: Record<string, string> = {}) {
  const out = mkdtempSync(join(scratch, 'out-'));
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, '../bin/ogm-qa-short.ts'), '--app', app, '--out', out, ...args],
    {
      env: {
        ...process.env,
        OGM_ENV_DIR: env,
        OGM_QA_BLOBS_ONLINE: room,
        OGM_QA_ALLOW_PUBLIC: '',
        GM_VERIFY_SOFTWARE_GL: '1',
        OGM_QA_LOAD_MAX: '1000',
        OGM_QA_MIN_FPS: '1',
        ...over,
      },
    },
  );
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => (text += String(part)));
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.doesNotMatch(text, /-secret/u, 'a session never reaches the output');
  const [folder] = readdirSync(out);
  const report = folder ? JSON.parse(readFileSync(join(out, folder, 'report.json'), 'utf8')) : undefined;
  return { code, text, report };
}

test('a healthy app passes: every released game opens, the save comes back, two players start a match', async () => {
  const { code, text, report } = await run(['--sha', sha]);
  assert.equal(code, 0, text);
  assert.deepEqual(opened.sort(), ['g_one', 'g_two']);
  assert.match(text, /^passed open every released game .*2 released games opened$/mu);
  assert.match(text, /^short check: passed; report in /mu);
  assert.match(text, /^exit=0 qa-short$/mu);
  assert.equal(report.answer, 'passed');
  assert.equal(report.steps.length, 4);
  assert.match(readFileSync(join(scratch, 'room-args'), 'utf8'), new RegExp(`^--until-match --app ${app} --out `, 'u'));
});

test('a broken game fails the run, and the steps after it still run', async () => {
  fault = 'game-error';
  const { code, text, report } = await run();
  assert.equal(code, 1, text);
  assert.match(text, /^failed open every released game .*: Game Two does not start; the app shows an error$/mu);
  assert.deepEqual(
    report.steps.map(({ result }: { result: string }) => result),
    ['pass', 'fail', 'pass', 'pass'],
  );
});

test('the same broken game on a machine that is too slow is inconclusive, never failed', async () => {
  fault = 'game-error';
  const { code, text } = await run([], { OGM_QA_MIN_FPS: '100000' });
  assert.equal(code, 75, text);
  assert.match(text, /^inconclusive open every released game .*this machine drew only \d+ frames.*Game Two/mu);
  assert.doesNotMatch(text, /^failed/mu);
});

test('the online match brings its own answer', async () => {
  roomSays(1, 'fail match starts for both (50 s, 60 and 60 fps): no board');
  const failed = await run();
  assert.equal(failed.code, 1, failed.text);
  assert.match(failed.text, /^failed two players start a match .*: fail match starts for both/mu);
  roomSays(75, 'blobs-online: inconclusive: no free browser slot on this machine');
  const unsure = await run();
  assert.equal(unsure.code, 75, unsure.text);
  assert.match(unsure.text, /^inconclusive two players start a match .*no free browser slot/mu);
});

test('another version than the one asked for fails, and nothing else runs', async () => {
  const { code, report } = await run(['--sha', 'b'.repeat(40)]);
  assert.equal(code, 1);
  assert.equal(report.steps.length, 1);
});

test('what says nothing about the version is inconclusive: a refused session, no answer, no session', async () => {
  fault = 'refused';
  assert.equal((await run()).code, 75);
  fault = '';
  assert.equal((await run(['--app', 'http://127.0.0.1:1'])).code, 75);
  assert.equal((await run([], { OGM_ENV_DIR: scratch })).code, 75);
});

test('bad usage and the public app are refused before anything runs', async () => {
  assert.equal((await run(['--minutes', 'soon'])).code, 64);
  assert.equal((await run(['--app', 'https://app.netlify.app'])).code, 65);
});

test('a save that does not come back, or is not stored, is a fault; one that another run holds is not', async () => {
  assert.equal(await saveAndReadBack(app, cookie, 'g_own'), 'the same save came back');
  assert.equal(await saveAndReadBack(app, cookie, 'g_own'), 'the same save came back');
  fault = 'save-lost';
  await assert.rejects(saveAndReadBack(app, cookie, 'g_own'), Fault);
  fault = 'save-refused';
  await assert.rejects(saveAndReadBack(app, cookie, 'g_own'), /the app answered 500/u);
  fault = 'save-held';
  await assert.rejects(saveAndReadBack(app, cookie, 'g_own'), Blocked);
});

test('only games that every player can open count', async () => {
  assert.deepEqual(
    (await releasedGames(app, cookie)).map(({ id }) => id),
    ['g_one', 'g_two'],
  );
});

test('a slow or busy machine turns a failed step into an inconclusive one, and never into a passed one', () => {
  const limits = { fps: 20, load: 1 };
  assert.equal(tooSlow({ fps: 60, load: 0.5 }, limits), undefined);
  assert.match(tooSlow({ fps: 9, load: 0.5 }, limits)!, /only 9 frames/u);
  assert.match(tooSlow({ fps: 60, load: 2.5 }, limits)!, /too busy/u);
  assert.match(tooSlow({ fps: null, load: 0 }, limits)!, /could not draw/u);
  const step = (result: 'pass' | 'fail' | 'inconclusive') => ({ step: 'x', seconds: 1, result, detail: 'seen' });
  assert.deepEqual(settle(step('fail'), 'slow'), { ...step('inconclusive'), detail: 'slow; seen' });
  assert.equal(settle(step('fail'), undefined).result, 'fail');
  assert.equal(settle(step('pass'), 'slow').result, 'pass');
  assert.equal(answer([step('pass'), step('pass')], 2), 'pass');
  assert.equal(answer([step('pass')], 2), 'inconclusive');
  assert.equal(answer([step('inconclusive'), step('fail')], 4), 'fail');
});
