import { createHash, createHmac } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { publishCardFiles, publishFrameObjects } from '../../../packages/asset-cdn/src/frame.js';
import { publishBuildObjects } from '../../../packages/asset-cdn/src/publish.js';
import { FsCdnTarget } from '../../../packages/asset-cdn/src/target.js';
import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../games-host/src/frame-observer.js';
import { checkWorker } from '../tools/check-worker.mjs';
import { startLocalGamesWorker } from './local-worker.js';

// The Worker with its real settings, bundled by wrangler and run by Cloudflare's own runtime over a local R2 bucket.
const secret = 'local-test-play-token-secret-0123456789';
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
let worker: Awaited<ReturnType<typeof startLocalGamesWorker>>;
const art = 'x'.repeat(200_000);

function token(seconds: number, g = 'g1', v = 'b1'): string {
  const claims = { g, v, u: 'someone', exp: Math.floor(Date.now() / 1000) + seconds };
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

const get = (path: string, method = 'GET', headers = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }>((resolve, reject) => {
    request(new URL(path, worker.origin), { method, headers, rejectUnauthorized: false }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }),
      );
    })
      .on('error', reject)
      .end();
  });

beforeAll(async () => {
  const root = await mkdtemp(join(tmpdir(), 'games-cdn-runtime-'));
  const build = join(root, 'build');
  await mkdir(join(build, 'assets'), { recursive: true });
  await writeFile(join(build, 'art.webp'), art);
  const entry = { url: 'art.webp', sourcePath: 'art.webp', sha256: sha(art), bytes: art.length };
  await writeFile(join(build, 'assets', 'cache-plan.json'), JSON.stringify({ version: 1, entries: [entry] }));
  // A build published with an older observer, which the Worker replaces with its own (#4535).
  const frameFiles = () => [
    { path: 'index.html?frameObserver=2', bytes: Buffer.from('<title>Game</title>') },
    { path: FRAME_OBSERVER_FILE, bytes: Buffer.from('/* an older observer */') },
  ];
  const store = new FsCdnTarget(join(root, 'store'));
  const { manifest } = await publishBuildObjects(store, build);
  const runtimeSource = 'var OGMFrameRuntime = {};';
  await publishFrameObjects(store, build, {
    gameId: 'g1',
    buildId: 'b1',
    manifest,
    runtimeSource,
    frameFiles,
  });
  await writeFile(join(build, 'trailer.mp4'), 'a trailer');
  await publishCardFiles(store, build, [join(build, 'trailer.mp4')]);
  const objects = await Promise.all(
    (await readdir(join(root, 'store'))).map(async (key) => [key, await readFile(join(root, 'store', key))] as const),
  );
  worker = await startLocalGamesWorker({ objects, secret, appOrigins: 'https://app.makeopen.test' });
}, 90_000);
afterAll(() => worker?.close());

it('serves a published build from R2 to a token of the API, and to nobody else', async () => {
  const entry = await get(`/g/g1/b1/index.html?t=${token(600)}`);
  expect(entry.status).toBe(200);
  expect(entry.headers['content-security-policy']).toContain('frame-ancestors https://app.makeopen.test;');
  const list = await get(`/g/g1/b1/files.json?t=${token(600)}`);
  const { files } = JSON.parse(list.body.toString()) as { files: Record<string, { key: string }> };
  const path = `/g/g1/b1/${files['art.webp']!.key}`;
  const file = await get(`${path}?t=${token(600)}`);
  expect([file.status, file.headers['content-type'], sha(file.body)]).toEqual([200, 'image/webp', sha(art)]);
  expect(file.headers['cache-control']).toBe('private, max-age=31536000, immutable');
  const head = await get(`${path}?t=${token(600)}`, 'HEAD');
  expect([head.status, head.headers['content-length'], head.body.length]).toEqual([200, String(art.length), 0]);

  for (const bad of ['', `?t=${token(-1)}`, `?t=${token(600)}x`]) expect((await get(`${path}${bad}`)).status).toBe(403);
  expect((await get(`/g/g1/b1/${sha('guess')}.webp?t=${token(600)}`)).status).toBe(404);
});

// Safari plays a video only from a server that sends it in parts.
it('serves the trailer of a card whole and in parts', async () => {
  const file = `${sha('a trailer')}.mp4`;
  const trailer = async (range?: string, method = 'GET') => {
    const path = `/card/${file}?t=${token(600, 'card', file)}`;
    const { status, headers, body } = await get(path, method, range ? { range } : {});
    expect([headers['content-type'], headers['accept-ranges']]).toEqual(['video/mp4', 'bytes']);
    return [status, headers['content-range'], headers['content-length'], body.toString()];
  };
  expect(await trailer()).toEqual([200, undefined, '9', 'a trailer']);
  expect(await trailer(undefined, 'HEAD')).toEqual([200, undefined, '9', '']);
  expect(await trailer('bytes=0-')).toEqual([206, 'bytes 0-8/9', '9', 'a trailer']);
  expect(await trailer('bytes=2-4')).toEqual([206, 'bytes 2-4/9', '3', 'tra']);
  expect(await trailer('bytes=-3')).toEqual([206, 'bytes 6-8/9', '3', 'ler']);
});

// ogm-games-cdn-deploy runs this on a new version's own address, and again on the domain after the switch.
it('passes the check before a switch, and each fault fails it by name', async () => {
  // The local runtime has a throwaway certificate, which Node's fetch cannot be told to accept.
  const fetch = async (input: URL) => {
    const { status, headers, body } = await get(input.pathname + input.search);
    return new Response(status === 204 ? null : body, { status, headers: headers as Record<string, string> });
  };
  const appOrigin = 'https://app.makeopen.test';
  const check = (changes: object = {}) =>
    checkWorker({ origin: worker.origin, secret, appOrigin, builds: ['g1/b1'], fetch, ...changes });
  expect(await check()).toEqual({ files: 5, scripts: 'not compressed' });
  // A Worker that serves something else as its observer.
  const observer = `${sha(FRAME_OBSERVER)}.js`;
  const wrongObserver = async (url: URL) => {
    const response = await fetch(url);
    if (!url.pathname.endsWith(observer)) return response;
    return new Response('/* not it */', { status: response.status, headers: response.headers });
  };
  await expect(check({ fetch: wrongObserver })).rejects.toThrow(`${observer} is not the file it names`);
  await expect(check({ secret: 'another-secret-of-at-least-32-characters' })).rejects.toThrow('answers 403 to a token');
  await expect(check({ builds: ['g1/b2'] })).rejects.toThrow('g1/b2 is not on Cloudflare; run ogm-games-upload');
  await expect(check({ appOrigin: 'https://other.test' })).rejects.toThrow('https://other.test may not show a game');
  // A Worker that lets a stranger in.
  const open = (url: URL) => fetch(url.searchParams.has('t') ? url : new URL(`${url.pathname}?t=${token(600)}`, url));
  await expect(check({ fetch: open })).rejects.toThrow('answers 200 to no token, not 403');
});
