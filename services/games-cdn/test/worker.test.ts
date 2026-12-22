import { createHash, createHmac } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

// The publish step's own code writes the objects, so the Worker is tested against the real ref and manifest format.
import { frameObjects, publishFrameObjects } from '../../../packages/asset-cdn/src/frame.js';
import { FsCdnTarget } from '../../../packages/asset-cdn/src/target.js';
import { handle, type Bucket, type Env } from '../src/index.js';

const SECRET = 'a-test-secret-of-at-least-32-bytes!!';
const NOW = 1_800_000_000;
const RUNTIME = 'var OGMFrameRuntime = { startFrameRuntime() {} };';
const ORIGIN = 'https://games.makeopen.test';

/** Signs like services/api/src/play-tokens/token.ts. */
function sign(claims: object, secret = SECRET): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8' };

/** An R2 binding over the directory store. */
function bucketAt(root: string): Bucket {
  return {
    async get(key) {
      const bytes = await readFile(join(root, key)).catch(() => null);
      if (!bytes) return null;
      return {
        body: new Blob([bytes]).stream(),
        size: bytes.length,
        httpMetadata: { contentType: TYPES[key.split('.').pop()!] ?? 'image/png' },
        text: async () => bytes.toString('utf8'),
      };
    },
  };
}

let env: Env;
const hero = Buffer.from('private hero art');
let privateAsset: string;
let publicAsset: string;

async function publishBuild(store: FsCdnTarget, gameId: string, buildId: string, isPublic: boolean, art: string) {
  const bytes = Buffer.from(art);
  const key = `${createHash('sha256').update(bytes).digest('hex')}.png`;
  await store.put(key, bytes);
  const manifest = Buffer.from(
    JSON.stringify({ version: 1, entries: [{ path: 'a/x.png', sha256: key.slice(0, 64), size: bytes.length, key }] }),
  );
  const manifestKey = `${createHash('sha256').update(manifest).digest('hex')}.json`;
  await store.put(manifestKey, manifest);
  const build = await mkdtemp(join(tmpdir(), 'games-cdn-build-'));
  await publishFrameObjects(store, build, {
    gameId,
    buildId,
    manifest: manifestKey,
    public: isPublic,
    runtimeSource: RUNTIME,
  });
  return key;
}

const get = (path: string, token?: string, method = 'GET') =>
  handle(new Request(`${ORIGIN}${path}${token ? `?t=${token}` : ''}`, { method }), env, NOW);

beforeAll(async () => {
  const root = await mkdtemp(join(tmpdir(), 'games-cdn-'));
  const store = new FsCdnTarget(root);
  privateAsset = await publishBuild(store, 'g_private', 'b1', false, hero.toString());
  publicAsset = await publishBuild(store, 'g_public', 'b1', true, 'public art');
  env = { BUCKET: bucketAt(root), PLAY_TOKEN_SECRET: SECRET, APP_ORIGINS: 'https://makeopen.test' };
});

describe('games CDN Worker (#3324)', () => {
  const valid = () => sign({ g: 'g_private', v: 'b1', u: 'user_1', exp: NOW + 600 });

  it('serves a private build entry and its hashed assets with a valid token', async () => {
    const entry = await get('/g/g_private/b1/index.html', valid());
    expect(entry.status).toBe(200);
    expect(entry.headers.get('cache-control')).toBe('no-store');
    expect(await entry.text()).toBe(frameObjects(RUNTIME).entry.bytes.toString());
    const policy = entry.headers.get('content-security-policy')!;
    expect(policy).toContain(
      `script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' ${ORIGIN}/g/g_private/b1/${frameObjects(RUNTIME).runtime.key}`,
    );
    expect(policy).toContain('frame-ancestors https://makeopen.test');
    expect(policy).toContain('sandbox allow-scripts allow-pointer-lock');

    const asset = await get(`/g/g_private/b1/${privateAsset}`, valid());
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(asset.headers.get('access-control-allow-origin')).toBe('*');
    expect(Buffer.from(await asset.arrayBuffer())).toEqual(hero);
    expect((await get(`/g/g_private/b1/${privateAsset}`, valid(), 'HEAD')).headers.get('content-length')).toBe(
      String(hero.length),
    );
  });

  it('refuses a private build without a token, with an expired token, or a forged one', async () => {
    expect((await get('/g/g_private/b1/index.html')).status).toBe(403);
    expect((await get(`/g/g_private/b1/${privateAsset}`)).status).toBe(403);
    const expired = sign({ g: 'g_private', v: 'b1', u: 'user_1', exp: NOW });
    expect((await get('/g/g_private/b1/index.html', expired)).status).toBe(403);
    expect((await get(`/g/g_private/b1/${privateAsset}`, expired)).status).toBe(403);
    const forged = sign(
      { g: 'g_private', v: 'b1', u: 'user_1', exp: NOW + 600 },
      'another-secret-of-32-bytes-or-more!',
    );
    expect((await get(`/g/g_private/b1/${privateAsset}`, forged)).status).toBe(403);
  });

  it('refuses a token for another game or version, and objects outside the build manifest', async () => {
    const otherGame = sign({ g: 'g_public', v: 'b1', u: 'user_1', exp: NOW + 600 });
    expect((await get('/g/g_private/b1/index.html', otherGame)).status).toBe(403);
    expect((await get(`/g/g_private/b1/${privateAsset}`, otherGame)).status).toBe(403);
    const otherBuild = sign({ g: 'g_private', v: 'b2', u: 'user_1', exp: NOW + 600 });
    expect((await get(`/g/g_private/b1/${privateAsset}`, otherBuild)).status).toBe(403);
    // A valid token for the public game cannot read the private game's object through the public game's path.
    expect((await get(`/g/g_public/b1/${privateAsset}`, otherGame)).status).toBe(404);
    expect((await get(`/g/g_public/b1/${privateAsset}`)).status).toBe(404);
  });

  it("serves a public game's entry and hashed assets without a token", async () => {
    const asset = await get(`/g/g_public/b1/${publicAsset}`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await asset.text()).toBe('public art');
    expect((await get('/g/g_public/b1/index.html')).status).toBe(200);
  });

  it('serves the runtime to the entry without a token, and nothing for an unknown build or path', async () => {
    const runtime = await get(`/g/g_private/b1/${frameObjects(RUNTIME).runtime.key}`);
    expect(runtime.status).toBe(200);
    expect(runtime.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await runtime.text()).toBe(RUNTIME);
    expect((await get('/g/g_private/b9/index.html', valid())).status).toBe(404);
    expect((await get('/g/g_private/b1/../secret', valid())).status).toBe(404);
    expect((await get('/g/g_private/b1/index.html', valid(), 'POST')).status).toBe(405);
  });

  // The bare domain is the marketing site: with it here, browsers refuse every game inside the app (#3644).
  it("lets the app's own address frame a game by default", async () => {
    const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
    const canonical = /<link rel="canonical" href="([^"]+)\/"/u.exec(await read('../../../apps/web/index.html'))?.[1];
    expect(canonical).toMatch(/^https:/u);
    expect(await read('../wrangler.toml')).toContain(`APP_ORIGINS = "${canonical}"`);
  });
});
