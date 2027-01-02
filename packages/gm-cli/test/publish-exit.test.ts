import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { publishVerdict } from '../src/publish-verdict.js';
import { tempDir } from './helpers.js';
import { git, operatorGame, writeGame } from './publish-game-fixture.js';

/*
 * The real `gm publish` as a process of its own against a stand-in API (#4794): a publish had printed its last line
 * and stayed, and the app update that waits for every publish stood still with it.
 */
const GM = fileURLToPath(new URL('../dist/index.js', import.meta.url));

let root: string;
let server: Server;
let api: string;
let checkout: string;
let sha: string;
let upload: { status: number; body: object };
let uploads = 0;
let answeredAt = 0;

const stub = (name: string, lines: string[]) =>
  writeFileSync(join(root, 'bin', name), ['#!/usr/bin/env bash', ...lines, ''].join('\n'), { mode: 0o755 });

beforeAll(async () => {
  root = tempDir('gm-publish-exit-');
  checkout = join(root, 'checkout');
  mkdirSync(checkout);
  git(checkout, 'init', '-q', '-b', 'main');
  writeGame(checkout, 'exit');
  git(checkout, 'add', '-A');
  git(checkout, 'commit', '-qm', 'game');
  sha = git(checkout, 'rev-parse', 'HEAD');

  mkdirSync(join(root, 'bin'));
  stub('pnpm', [
    'if [[ "$*" == "store path" ]]; then echo "$HOME/store/v10"; exit 0; fi',
    'case "$*" in *build*) exec sh build.sh ;; esac',
  ]);
  stub('codex', ['while [[ "$1" != -- ]]; do shift; done', 'shift', '[[ "$1" == unshare ]] && shift 2', 'exec "$@"']);
  stub('gh', ['exit 1']);

  server = createServer((request, response) => {
    request.resume().on('end', () => {
      const path = request.url!.replace('/internal/operator/games/blobs', '');
      const answer = (status: number, body: object) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (path === '') return answer(200, operatorGame('games/blobs', checkout, sha));
      if (path === '/publish-checks') return answer(201, { id: 'pc_1' });
      if (path.endsWith('/prototype-review-check')) return answer(200, {});
      if (path === '/prototype-reviews') return answer(201, { id: 'review-1', state: 'posted' });
      /* The head of an answer whose body never ends. */
      if (path.endsWith('/input-check')) return response.writeHead(404).write('{');
      if (path !== '/builds') return answer(404, {});
      uploads += 1;
      answeredAt = Date.now();
      return answer(upload.status, upload.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const PUBLISHED = {
  status: 201,
  body: { state: 'done', jobId: 'j_1', buildId: 'build_1', publishResult: 'published' },
};

/** Runs the built command; `preload` runs first in its process, and `reader` may stop reading its output. */
async function publish(options: { preload?: string; reader?: (child: ReturnType<typeof spawn>) => void } = {}) {
  const home = tempDir('gm-publish-exit-home-');
  const logs = tempDir('gm-publish-exit-logs-');
  const preload = options.preload ? ['--import', `data:text/javascript,${encodeURIComponent(options.preload)}`] : [];
  const child = spawn(process.execPath, [...preload, GM, 'publish', 'blobs', '--sha', sha, '--api', api], {
    cwd: root,
    env: {
      // eslint-disable-next-line no-restricted-properties -- the command finds git and node on the caller's path
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      HOME: home,
      STAND_IN_PORT: new URL(api).port,
      OGM_INTERNAL_TOKEN: 'internal-token-of-the-stand-in',
      OGM_APP_ORIGIN: 'https://play.example',
      OGM_ENV_DIR: home,
      BUILD_ARGS_LOG: join(logs, 'args'),
      BUILD_ENV_LOG: join(logs, 'env'),
      ...Object.fromEntries(
        ['GM', 'GAME_BOOT', 'GAME_PLAY', 'BLOBS_ONLINE', 'GAME_HEALTH_QUEUE'].map((name) => [`OGM_QA_${name}`, 'true']),
      ),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const seen: { at: number; text: string }[] = [];
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => {
    out += text;
    seen.push({ at: Date.now(), text });
  });
  child.stderr.setEncoding('utf8').on('data', (text: string) => {
    err += text;
    seen.push({ at: Date.now(), text });
  });
  options.reader?.(child);
  const giveUp = setTimeout(() => child.kill('SIGKILL'), 40_000);
  let ended = 0;
  child.once('exit', () => (ended = Date.now()));
  const [code, signal] = await new Promise<[number | null, string | null]>((resolve) =>
    child.once('close', (...end) => resolve(end)),
  );
  clearTimeout(giveUp);
  const sinceLastMs = (text: string) => ended - (seen.find((one) => one.text.includes(text))?.at ?? 0);
  return {
    code,
    signal,
    out,
    err,
    stayedMs: ended - (seen.at(-1)?.at ?? 0),
    sinceLastMs,
    sinceAnswerMs: ended - answeredAt,
  };
}

const REFUSED = { status: 422, body: { reason: 'auto_publish_failed', errors: ['the game does not start'] } };
/* A connection and a timer that nobody closes, as a library in the command could leave them. */
const LEAK = `import { connect } from 'node:net';
  connect({ port: process.env.STAND_IN_PORT, host: '127.0.0.1' }); setInterval(() => {}, 60_000);`;
const ENDED_MS = 5_000;

describe('gm publish as a process', () => {
  it.each([
    ['success', PUBLISHED, 0],
    ['refusal', REFUSED, 1],
  ])(
    'ends by itself after a %s',
    async (_name, answer, code) => {
      upload = answer;
      const run = await publish();
      expect(run).toMatchObject({ code, signal: null });
      expect(run.stayedMs).toBeLessThan(ENDED_MS);
      expect(run.err).not.toContain('still open');
    },
    60_000,
  );

  it.each([
    ['success', PUBLISHED, 0, 'play https://play.example/'],
    ['refusal', REFUSED, 1, 'the game does not start'],
  ])(
    'ends after a %s with a handle left open, and names it',
    async (_name, answer, code, last) => {
      upload = answer;
      const run = await publish({ preload: LEAK });
      expect(run).toMatchObject({ code, signal: null });
      expect(run.sinceLastMs(last)).toBeLessThan(ENDED_MS);
      expect(run.err).toMatch(/still open: .*Socket to 127\.0\.0\.1:\d+.*Timeout/u);
    },
    60_000,
  );

  it('writes all of its output before it ends a process with a handle left open', async () => {
    upload = { status: 422, body: { reason: 'auto_publish_failed', errors: ['x'.repeat(2_000_000), 'the last line'] } };
    const run = await publish({
      preload: LEAK,
      reader: ({ stderr }) => {
        stderr!.pause();
        setTimeout(() => stderr!.resume(), 4_000);
      },
    });
    expect(run.code).toBe(1);
    expect(run.err).toContain(`${'x'.repeat(2_000_000)}\n  the last line\n`);
  }, 60_000);

  it.each([
    ['success', PUBLISHED, 0],
    ['refusal', REFUSED, 1],
  ])(
    'finishes and ends after a %s when nobody reads its output any more',
    async (_name, answer, code) => {
      upload = answer;
      uploads = 0;
      const run = await publish({
        preload: LEAK,
        reader: ({ stdout, stderr }) => {
          stdout!.destroy();
          stderr!.destroy();
        },
      });
      expect(uploads).toBe(1);
      expect(run).toMatchObject({ code, signal: null });
      expect(run.sinceAnswerMs).toBeLessThan(ENDED_MS + 5_000);
    },
    60_000,
  );

  it('ends when the API leaves an answer about the input check unfinished', async () => {
    upload = { status: 201, body: { ...PUBLISHED.body, publishResult: 'skipped', skipReason: 'private' } };
    const run = await publish();
    expect(run).toMatchObject({ code: 0, signal: null });
    expect(run.sinceLastMs('play https://play.example/')).toBeLessThan(ENDED_MS);
    expect(run.err).toContain('HTTP 404 for the input check');
    expect(run.err).not.toContain('still open');
  }, 60_000);
});

it('does not wait for what a release check left running with its output open', async () => {
  const coreRoot = tempDir('gm-publish-exit-core-');
  mkdirSync(join(coreRoot, 'ops/bin'), { recursive: true });
  writeFileSync(
    join(coreRoot, 'ops/bin/ogm-qa-release-check.ts'),
    `import { spawn } from 'node:child_process';
     spawn('sleep', ['15'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }).unref();
     console.log('{"publishResult":"published"}');`,
  );
  const started = Date.now();
  const verdict = await publishVerdict(
    { err: () => undefined },
    { publishResult: 'pending' },
    { api: `${api}/none`, token: 't', coreRoot, gameId: 'g_blobs', buildId: 'build_1', env: {} },
  );
  expect(verdict.answer.publishResult).toBe('published');
  expect(Date.now() - started).toBeLessThan(10_000);
}, 30_000);
