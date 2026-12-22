import { createHash, createHmac } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

// The publish step's own code writes the objects, so the Worker is tested against the real formats.
import {
  buildRefKey,
  frameObjects,
  publishCardFiles,
  publishFrameObjects,
} from '../../../packages/asset-cdn/src/frame.js';
import { publishBuildObjects } from '../../../packages/asset-cdn/src/publish.js';
import { FsCdnTarget } from '../../../packages/asset-cdn/src/target.js';
import { handle, type Bucket, type Env } from '../src/index.js';

const SECRET = 'a-test-secret-of-at-least-32-bytes!!';
const NOW = 1_800_000_000;
const RUNTIME = 'var OGMFrameRuntime = { startFrameRuntime() {} };';
const ORIGIN = 'https://games.makeopen.test';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const runtimePath = `/frame-runtime/${sha(RUNTIME)}.js`;

/** Signs like services/api/src/play-tokens/token.ts. */
function sign(claims: object, secret = SECRET): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
const token = (g: string, v = 'b1', exp = NOW + 600) => sign({ g, v, u: 'someone', exp });

let root: string;
let store: FsCdnTarget;
let env: Env;
/** Every object the Worker read. */
const reads: string[] = [];

/** An R2 binding over the directory store. */
const bucket: Bucket = {
  async get(key, options) {
    reads.push(key);
    const bytes = await readFile(join(root, key)).catch(() => null);
    if (!bytes) return null;
    const [, from, to] = /^bytes=(\d+)-(\d+)$/u.exec(options?.range?.get('range') ?? '') ?? [];
    const range = from && to ? { offset: Number(from), length: Number(to) - Number(from) + 1 } : undefined;
    return {
      body: new Blob([range ? bytes.subarray(range.offset, range.offset + range.length) : bytes]).stream(),
      size: bytes.length,
      ...(range ? { range } : {}),
      httpMetadata: { contentType: key.endsWith('.html') ? 'text/html; charset=utf-8' : 'image/png' },
      text: async () => bytes.toString('utf8'),
    };
  },
};

/** Publishes a build whose files hold `text`, with a page of its own, and returns the names of its objects. */
async function publishBuild(gameId: string, buildId: string, text: string, runtimeSource = RUNTIME) {
  const build = await mkdtemp(join(tmpdir(), 'games-cdn-build-'));
  const files = { 'index.html': `<script>${text}</script>`, 'hero.png': text };
  const entries = Object.entries(files).map(([path, body]) => ({
    url: path,
    sourcePath: path,
    sha256: sha(body),
    bytes: body.length,
  }));
  await mkdir(join(build, 'assets'));
  for (const [path, body] of Object.entries(files)) await writeFile(join(build, path), body);
  await writeFile(join(build, 'assets', 'cache-plan.json'), JSON.stringify({ version: 1, entries }));
  const { manifest } = await publishBuildObjects(store, build);
  const frameFiles = () => [];
  const ref = await publishFrameObjects(store, build, { gameId, buildId, manifest, runtimeSource, frameFiles });
  return { ...ref, page: `${sha(files['index.html'])}.html`, hero: `${sha(text)}.png` };
}

const get = (path: string, t?: string, method = 'GET', now = NOW) =>
  handle(new Request(`${ORIGIN}${path}${t ? `${path.includes('?') ? '&' : '?'}t=${t}` : ''}`, { method }), env, now);
const status = async (...args: Parameters<typeof get>) => (await get(...args)).status;

let secret: Awaited<ReturnType<typeof publishBuild>>;
let listed: Awaited<ReturnType<typeof publishBuild>>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'games-cdn-'));
  store = new FsCdnTarget(root);
  env = { BUCKET: bucket, PLAY_TOKEN_SECRET: SECRET, APP_ORIGINS: 'https://app.makeopen.test' };
  secret = await publishBuild('g_private', 'b1', 'private hero art');
  listed = await publishBuild('g_listed', 'b1', 'listed hero art');
});
beforeEach(() => void (reads.length = 0));

describe('games Worker (#3324)', () => {
  it('serves a build its entry, its file list and its files with a play token', async () => {
    const entry = await get('/g/g_private/b1/index.html', token('g_private'));
    expect(entry.status).toBe(200);
    expect(entry.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(await entry.text()).toBe(frameObjects(RUNTIME).entry.bytes.toString());
    const policy = entry.headers.get('content-security-policy')!;
    expect(policy).toContain(`script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' ${ORIGIN}${runtimePath};`);
    expect(policy).toContain('frame-ancestors https://app.makeopen.test;');
    expect(policy).toContain('sandbox allow-scripts allow-pointer-lock');

    const list = await get('/g/g_private/b1/files.json', token('g_private'));
    expect(list.headers.get('cache-control')).toBe('no-store');
    const { files } = (await list.json()) as { files: Record<string, { key: string }> };
    expect(files['hero.png']!.key).toBe(secret.hero);
    // The app sends the hash of the list it has, and downloads it again only when it changed.
    const have = `/g/g_private/b1/files.json?have=${secret.files.slice(0, 64)}`;
    expect(await status(have, token('g_private'))).toBe(204);
    expect(await status(`${have}0`, token('g_private'))).toBe(200);

    const hero = await get(`/g/g_private/b1/${secret.hero}`, token('g_private'));
    expect(hero.status).toBe(200);
    expect(hero.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(hero.headers.get('access-control-allow-origin')).toBe('*');
    expect(hero.headers.get('content-type')).toBe('image/png');
    expect(await hero.text()).toBe('private hero art');
    // Cloudflare may compress a file, but never change a page: the app checks its hash.
    const page = await get(`/g/g_private/b1/${secret.page}`, token('g_private'));
    expect(page.headers.get('cache-control')).toBe('private, max-age=31536000, immutable, no-transform');
    const head = await get(`/g/g_private/b1/${secret.hero}`, token('g_private'), 'HEAD');
    expect([head.headers.get('content-length'), await head.text()]).toEqual(['16', '']);
  });

  it('serves the frame runtime to anyone, once for all games', async () => {
    const runtime = await get(runtimePath);
    expect(runtime.status).toBe(200);
    expect(runtime.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(runtime.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await runtime.text()).toBe(RUNTIME);
  });

  it('serves a build that was uploaded again within a minute', async () => {
    await publishBuild('g_again', 'b1', 'x');
    const page = async (now: number) =>
      (await get('/g/g_again/b1/index.html', token('g_again', 'b1', now + 600), 'GET', now)).text();
    const before = await page(NOW);
    await publishBuild('g_again', 'b1', 'x', 'var OGMFrameRuntime = 2;');
    expect(await page(NOW + 59)).toBe(before);
    expect(await page(NOW + 60)).toBe(frameObjects('var OGMFrameRuntime = 2;').entry.bytes.toString());
  });
});

describe('games Worker, someone without access (#3324)', () => {
  const [body, signature] = token('g_private').split('.') as [string, string];
  const claims = { g: 'g_private', v: 'b1', u: 'someone', exp: NOW + 600 };
  const forged: Record<string, string | undefined> = {
    'no token': undefined,
    'an expired token': token('g_private', 'b1', NOW),
    'a token for another game': token('g_listed'),
    'a token for another version': token('g_private', 'b2'),
    'a token signed with another secret': sign(claims, 'another-secret-of-32-bytes-or-more!!'),
    'a token signed with nothing': sign(claims, ''),
    'a changed token': `${Buffer.from(JSON.stringify({ ...claims, exp: NOW + 9e6 })).toString('base64url')}.${signature}`,
    'a token without a signature': `${body}.`,
    'a token without an end': sign({ ...claims, exp: undefined }),
    'a token that never ends': sign({ ...claims, exp: 'never' }),
    'a token for a list of games': sign({ ...claims, g: ['g_private'] }),
  };

  it.each(Object.entries(forged))('gets nothing of a private game with %s', async (_what, bad) => {
    // Someone with access just played it, so this isolate holds the build's ref and list.
    expect(await status(`/g/g_private/b1/${secret.hero}`, token('g_private'))).toBe(200);
    reads.length = 0;
    for (const name of ['index.html', 'files.json', secret.hero, secret.page, secret.files, secret.manifest])
      for (const method of ['GET', 'HEAD']) {
        const answer = await get(`/g/g_private/b1/${name}`, bad, method);
        expect([name, answer.status, answer.headers.get('cache-control')]).toEqual([name, 403, 'no-store']);
      }
    // The answer is the same for a game, a build and a file that do not exist, and none of them costs a read.
    for (const path of ['/g/g_nobody/b1/index.html', '/g/g_private/b9/index.html', `/g/g_private/b1/${sha('no')}.png`])
      expect(await status(path, bad)).toBe(403);
    expect(reads).toEqual([]);
  });

  it('gets nothing when the Worker has no secret', async () => {
    const bare = { ...env, PLAY_TOKEN_SECRET: '' };
    const request = new Request(`${ORIGIN}/g/g_private/b1/index.html?t=${sign(claims, '')}`);
    expect((await handle(request, bare, NOW)).status).toBe(403);
  });
});

describe('games Worker, someone who plays another game (#3324)', () => {
  it('gets nothing of a listed game without a token: its files hold paid packs', async () => {
    expect(await status(`/g/g_listed/b1/${listed.hero}`)).toBe(403);
    expect(await status('/g/g_listed/b1/files.json')).toBe(403);
    expect(await status(`/g/g_listed/b1/${listed.hero}`, token('g_listed'))).toBe(200);
  });

  it('cannot reach another build through one they may play, even with the exact file name', async () => {
    const allowed = token('g_listed');
    for (const name of [secret.hero, secret.page, secret.files, secret.manifest, secret.key])
      expect([name, await status(`/g/g_listed/b1/${name}`, allowed)]).toEqual([name, 404]);
    // Nor their own build's internal objects.
    for (const name of [listed.key, listed.manifest, listed.files])
      expect([name, await status(`/g/g_listed/b1/${name}`, allowed)]).toEqual([name, 404]);
    // The one address without a token opens the platform's script only.
    for (const name of [secret.hero, secret.page, secret.files])
      expect(await status(`/frame-runtime/${name.slice(0, 64)}.js`)).toBe(404);
  });

  it('gets nowhere with tricks in the address', async () => {
    const allowed = token('g_listed');
    const hash = secret.hero.slice(0, 64);
    for (const path of [
      `/g/g_listed/b1/../../g_private/b1/${secret.hero}`,
      `/g/g_listed/b1/%2e%2e/%2e%2e/g_private/b1/${secret.hero}`,
      `/g/g_listed/b1/..%2f..%2fg_private%2fb1%2f${secret.hero}`,
      `/g/g_listed/b1//${secret.hero}`,
      `/g/g_listed/b1/a/${secret.hero}`,
      `/g/g_listed%2Fb1/${secret.hero}`,
      `/g/g_listed/b1/${hash.toUpperCase()}.png`,
      `/g/g_listed/b1/${secret.hero}%00.png`,
      `/g/g_listed/b1/${secret.hero}/`,
      `/g/g_listed/b1/${secret.hero}%0a`,
      `/G/g_listed/b1/${listed.hero}`,
      `/${secret.hero}`,
      `/ogm-assets/${secret.hero}`,
      `/${buildRefKey('g_private', 'b1')}`,
      '/',
    ]) {
      const answer = await get(path, allowed);
      expect([path, answer.status >= 403 && answer.status <= 404]).toEqual([path, true]);
    }
    // The first of two tokens counts, whichever it is.
    expect(await status(`/g/g_private/b1/${secret.hero}?t=${allowed}`, token('g_private'))).toBe(403);
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS'])
      expect(await status(`/g/g_listed/b1/${listed.hero}`, allowed, method)).toBe(405);
  });

  it('finds nothing in a shared cache after an allowed request', async () => {
    const names = ['index.html', 'files.json', secret.hero, secret.page];
    for (const name of names) {
      const answer = await get(`/g/g_private/b1/${name}`, token('g_private'));
      expect([name, answer.status]).toEqual([name, 200]);
      // RFC 9111: a shared cache, Cloudflare's own included, stores neither of these.
      expect([name, /^(?:no-store|private, )/u.test(answer.headers.get('cache-control')!)]).toEqual([name, true]);
      expect(answer.headers.has('set-cookie')).toBe(false);
    }
  });

  it('cannot use a page of a game as a page of this site', async () => {
    // A maker can link someone to a page of their own game, with their own token. This address is on the app's site.
    for (const name of [secret.page, secret.hero]) {
      const answer = await get(`/g/g_private/b1/${name}`, token('g_private'));
      expect(answer.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
      expect(answer.headers.get('content-disposition')).toBe('attachment');
      expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });

  // The bare domain is the marketing site: with it here, browsers refuse every game inside the app (#3644).
  it("lets the app's own address frame a game by default", async () => {
    const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
    const canonical = /<link rel="canonical" href="([^"]+)\/"/u.exec(await read('../../../apps/web/index.html'))?.[1];
    expect(canonical).toMatch(/^https:/u);
    expect(await read('../wrangler.toml')).toContain(`APP_ORIGINS = "${canonical}"`);
  });

  describe('pictures of a card (#3723)', () => {
    const name = `${sha('a cover')}.png`;
    const pass = (g = 'g_1', exp = NOW + 600) => sign({ g, v: 'card', u: '', exp });
    beforeAll(async () => {
      await publishCardFiles(store, await mkdtemp(join(tmpdir(), 'games-cdn-card-')), [
        { bytes: Buffer.from('a cover'), extension: 'png' },
      ]);
    });

    it('serves one with the pass of its game, to be kept for good', async () => {
      const picture = await get(`/card/g_1/${name}`, pass());
      expect([picture.status, await picture.text()]).toEqual([200, 'a cover']);
      expect(picture.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
      expect(await status(`/card/g_1/${sha('another')}.png`, pass())).toBe(404);
    });

    it.each([
      ['no pass', undefined],
      ["another game's pass", pass('g_2')],
      ['an old pass', pass('g_1', NOW - 1)],
      ["a player's token for the game", token('g_1')],
    ])('refuses %s', async (_what, bad) => {
      expect(await status(`/card/g_1/${name}`, bad)).toBe(403);
    });

    it('opens nothing of the game itself', async () => {
      expect(await status('/g/g_private/b1/index.html', pass('g_private'))).toBe(403);
      // A game's file has another name in the store, so knowing its hash does not help either.
      expect(await status(`/card/g_private/${secret.hero}`, pass('g_private'))).toBe(404);
    });

    it('sends a part, as Safari asks for a video', async () => {
      const request = new Request(`${ORIGIN}/card/g_1/${name}?t=${pass()}`, { headers: { range: 'bytes=2-4' } });
      const part = await handle(request, env, NOW);
      expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-4/7', 'cov']);
    });
  });
});
