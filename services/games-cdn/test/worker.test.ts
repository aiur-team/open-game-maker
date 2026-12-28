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
import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../games-host/src/frame-observer.js';
import { handle, type Bucket, type Edge, type Env } from '../src/index.js';

const SECRET = 'a-test-secret-of-at-least-32-bytes!!';
const NOW = 1_800_000_000;
const RUNTIME = 'var OGMFrameRuntime = { startFrameRuntime() {} };';
const ORIGIN = 'https://games.makeopen.test';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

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

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', mp3: 'audio/mpeg' };

/** Every part the Worker asked R2 to cut. */
const cuts: string[] = [];

/** An R2 binding over the directory store, which cuts a `bytes=` range or an `{ offset, length }` part, as R2 does. */
const bucket: Bucket = {
  async get(key, options) {
    reads.push(key);
    const bytes = await readFile(join(root, key)).catch(() => null);
    if (!bytes) return null;
    const range = options?.range;
    const asked = range instanceof Headers ? /^bytes=(\d*)-(\d*)$/u.exec(range.get('range') ?? '') : null;
    let offset = !asked ? 0 : asked[1] ? Number(asked[1]) : bytes.length - Number(asked[2]);
    let end = asked?.[1] && asked[2] ? Math.min(Number(asked[2]), bytes.length - 1) : bytes.length - 1;
    if (range && !(range instanceof Headers)) [offset, end] = [range.offset, range.offset + range.length - 1];
    if (range) cuts.push(`${offset}-${end}`);
    if (offset > end || end >= bytes.length) throw new Error('InvalidRange'); // R2 refuses a part it cannot cut
    return {
      body: new Blob([bytes.subarray(offset, end + 1)]).stream(),
      size: bytes.length,
      ...(range && (asked || !(range instanceof Headers)) ? { range: { offset, length: end - offset + 1 } } : {}),
      httpMetadata: { contentType: TYPES[key.split('.').pop()!] ?? 'image/png' },
      text: async () => bytes.toString('utf8'),
    };
  },
  async head(key) {
    const bytes = await readFile(join(root, key)).catch(() => null);
    return bytes && { size: bytes.length };
  },
};

/** Publishes a build whose files hold `text`, with a page of its own, and returns the names of its objects. */
async function publishBuild(
  gameId: string,
  buildId: string,
  text: string,
  runtimeSource = RUNTIME,
  extra: { path: string; bytes: Buffer }[] = [],
) {
  const build = await mkdtemp(join(tmpdir(), 'games-cdn-build-'));
  const files = { 'index.html': `<script>${text}</script>`, 'hero.png': text, 'media/track.mp3': `${text} track` };
  const entries = Object.entries(files).map(([path, body]) => ({
    url: path,
    sourcePath: path,
    sha256: sha(body),
    bytes: body.length,
  }));
  await mkdir(join(build, 'assets'));
  await mkdir(join(build, 'media'));
  for (const [path, body] of Object.entries(files)) await writeFile(join(build, path), body);
  await writeFile(join(build, 'assets', 'cache-plan.json'), JSON.stringify({ version: 1, entries }));
  const { manifest } = await publishBuildObjects(store, build);
  const frameFiles = () => extra;
  const ref = await publishFrameObjects(store, build, { gameId, buildId, manifest, runtimeSource, frameFiles });
  return {
    ...ref,
    page: `${sha(files['index.html'])}.html`,
    hero: `${sha(text)}.png`,
    track: `${sha(files['media/track.mp3'])}.mp3`,
  };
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
beforeEach(() => void (reads.length = cuts.length = 0));

describe('games Worker (#3324)', () => {
  it('serves a build its entry, its file list and its files with a play token', async () => {
    const entry = await get('/g/g_private/b1/index.html', token('g_private'));
    expect(entry.status).toBe(200);
    expect(entry.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(await entry.text()).toBe(frameObjects(RUNTIME).entry.bytes.toString());
    const policy = entry.headers.get('content-security-policy')!;
    expect(policy).toContain("script-src 'unsafe-inline' blob: 'wasm-unsafe-eval';");
    expect(policy).toContain('frame-ancestors https://app.makeopen.test;');
    expect(policy).toContain('sandbox allow-scripts allow-pointer-lock');

    const list = await get('/g/g_private/b1/files.json', token('g_private'));
    expect(list.headers.get('cache-control')).toBe('no-store');
    const { files } = (await list.json()) as { files: Record<string, { key: string }> };
    expect(files['hero.png']!.key).toBe(secret.hero);
    // The frame's runtime is one of the build's files, under the same name for every game.
    const runtime = await get(`/g/g_private/b1/${files['__ogm_frame_runtime.js']!.key}`, token('g_private'));
    expect(await runtime.text()).toBe(RUNTIME);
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

  it('serves a build that was uploaded again within a minute', async () => {
    await publishBuild('g_again', 'b1', 'x');
    const page = async (now: number) =>
      (await get('/g/g_again/b1/index.html', token('g_again', 'b1', now + 600), 'GET', now)).text();
    const before = await page(NOW);
    await publishBuild('g_again', 'b1', 'x', 'var OGMFrameRuntime = 2;');
    expect(await page(NOW + 59)).toBe(before);
    expect(await page(NOW + 60)).toBe(frameObjects('var OGMFrameRuntime = 2;').entry.bytes.toString());
  });

  it('serves a build its audio in parts, and whole after a part (#4416)', async () => {
    const path = `${ORIGIN}/g/g_private/b1/${secret.track}?t=${token('g_private')}`;
    const ask = (range?: string) => handle(new Request(path, range ? { headers: { range } } : undefined), env, NOW);
    const whole = 'private hero art track';
    const part = await ask('bytes=8-11');
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([
      206,
      `bytes 8-11/${whole.length}`,
      'hero',
    ]);
    expect([part.headers.get('content-length'), part.headers.get('accept-ranges')]).toEqual(['4', 'bytes']);
    expect(part.headers.get('content-type')).toBe('audio/mpeg');
    // The app reads it from another origin, and needs the whole length from the first part.
    expect(part.headers.get('access-control-expose-headers')).toContain('Content-Range');
    expect(await (await ask('bytes=-5')).text()).toBe('track');
    const full = await ask();
    expect([full.status, full.headers.get('content-length'), await full.text()]).toEqual([200, '22', whole]);
    // A part past the end is refused here, as games-host refuses it, and never reaches R2. HEAD gets the whole length.
    for (const outside of ['bytes=22-', 'bytes=9-3', 'bytes=-0']) {
      const past = await ask(outside);
      expect([past.status, past.headers.get('content-range'), await past.text()]).toEqual([416, 'bytes */22', '']);
    }
    expect(cuts).toEqual(['8-11', '17-21']);
    const head = await handle(new Request(path, { method: 'HEAD', headers: { range: 'bytes=0-1' } }), env, NOW);
    expect([head.status, head.headers.get('content-length'), head.headers.get('content-range')]).toEqual([
      200,
      '22',
      null,
    ]);
    // The entry and the file list are never cut.
    for (const name of ['index.html', 'files.json']) {
      const url = `${ORIGIN}/g/g_private/b1/${name}?t=${token('g_private')}`;
      expect((await handle(new Request(url, { headers: { range: 'bytes=0-1' } }), env, NOW)).status).toBe(200);
    }
  });
});

describe('games Worker, two builds of one game (#4124)', () => {
  it('never gives a build the file that another build of the game has under the same name', async () => {
    const old = await publishBuild('g_two', 'b1', 'old');
    const next = await publishBuild('g_two', 'b2', 'new');
    // Back and forth, with the refs and lists of both builds in the Worker's memory.
    for (const [build, own, other, text] of [
      ['b1', old, next, 'old'],
      ['b2', next, old, 'new'],
      ['b1', old, next, 'old'],
    ] as const) {
      const pass = token('g_two', build);
      const list = await get(`/g/g_two/${build}/files.json`, pass);
      const { files } = (await list.json()) as { files: Record<string, { key: string }> };
      // A name is only an entry in the build's own list; the address that a browser keeps carries build and hash.
      expect(files['hero.png']!.key).toBe(own.hero);
      expect(await (await get(`/g/g_two/${build}/${own.hero}`, pass)).text()).toBe(text);
      expect(await status(`/g/g_two/${build}/${other.hero}`, pass)).toBe(404);
      expect(await status(`/g/g_two/${build}/hero.png`, pass)).toBe(404);
    }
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
});

describe('games Worker, pictures of a card (#3723)', () => {
  const file = `${sha('a cover')}.png`;
  const pass = (name = file, exp = NOW + 600) => sign({ g: 'card', v: name, u: '', exp });
  let hero: string;
  beforeAll(async () => {
    const build = await mkdtemp(join(tmpdir(), 'games-cdn-card-'));
    await writeFile(join(build, 'thumbnail.png'), 'a cover');
    expect(await publishCardFiles(store, build, [join(build, 'thumbnail.png')])).toEqual([file]);
    ({ hero } = await publishBuild('g_1', 'b_card', 'a hero'));
  });

  it('serves one with its own pass, to be kept for good', async () => {
    const picture = await get(`/card/${file}`, pass());
    expect([picture.status, await picture.text()]).toEqual([200, 'a cover']);
    expect(picture.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(picture.headers.get('etag')).toBe(`"${file.slice(0, 64)}"`);
    // #4416: another origin reads the length of a part, so that a loading track can be read as it plays.
    expect(picture.headers.get('access-control-expose-headers')).toContain('Content-Range');
    const gone = `${sha('another')}.png`;
    expect(await status(`/card/${gone}`, pass(gone))).toBe(404);
  });

  it('answers the second request from the edge, but nobody without the pass', async () => {
    const kept = new Map<string, Response>();
    const work: Promise<unknown>[] = [];
    const edge: Edge = {
      cache: {
        match: async (request) => kept.get((request as Request).url)?.clone(),
        put: async (address, answer) => void kept.set(address as string, answer),
      },
      waitUntil: (task) => void work.push(task),
    };
    const ask = (t: string) => handle(new Request(`${ORIGIN}/card/${file}?t=${t}`), env, NOW, edge);
    const first = await ask(pass());
    expect([first.headers.get('x-ogm-edge'), await first.text()]).toEqual([null, 'a cover']);
    await Promise.all(work);
    // As an entry kept before #4416, without the exposed length.
    for (const answer of kept.values()) answer.headers.delete('access-control-expose-headers');
    reads.length = 0;
    const second = await ask(pass(file, NOW + 9000));
    expect([second.headers.get('x-ogm-edge'), await second.text()]).toEqual(['hit', 'a cover']);
    expect(second.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(second.headers.get('access-control-expose-headers')).toContain('Content-Range');
    expect(reads).toEqual([]);
    expect((await ask(pass(file, NOW - 1))).status).toBe(403);
    // The address that the edge keeps it under is no way in.
    for (const address of kept.keys()) expect((await handle(new Request(address), env, NOW, edge)).status).toBe(404);
  });

  it('keeps the whole file at the edge after a request for a part (#4416)', async () => {
    const kept = new Map<string, Response>();
    const work: Promise<unknown>[] = [];
    const edge: Edge = {
      cache: {
        match: async (request) => kept.get((request as Request).url)?.clone(),
        put: async (address, answer) => void kept.set(address as string, answer),
      },
      waitUntil: (task) => void work.push(task),
    };
    const ask = (range?: string) =>
      handle(
        new Request(`${ORIGIN}/card/${file}?t=${pass()}`, range ? { headers: { range } } : undefined),
        env,
        NOW,
        edge,
      );
    const part = await ask('bytes=2-4');
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-4/7', 'cov']);
    await Promise.all(work);
    expect([...kept.values()].map((answer) => answer.status)).toEqual([200]);
    const full = await ask();
    expect([full.status, full.headers.get('x-ogm-edge'), await full.text()]).toEqual([200, 'hit', 'a cover']);
  });

  it.each([
    ['no pass', undefined],
    ['the pass of another picture', pass(`${sha('another')}.png`)],
    ['an old pass', pass(file, NOW - 1)],
    ["a player's token for a game", token('g_1', file)],
  ])('refuses %s', async (_what, bad) => {
    expect(await status(`/card/${file}`, bad)).toBe(403);
  });

  it('opens nothing else of the game', async () => {
    for (const path of ['index.html', 'files.json', hero])
      expect(await status(`/g/g_1/b_card/${path}`, pass())).toBe(403);
    expect(await status(`/card/${hero}`, pass())).toBe(403);
    expect(await status(`/g/g_1/b_card/${hero}`, token('g_1', 'b_card'))).toBe(200);
  });
});

describe('games Worker, the platform observer in every build (#4535)', () => {
  type Files = Record<string, { key: string; bytes: number }>;
  const OLD = 'old observer';
  const current = `${sha(FRAME_OBSERVER)}.js`;
  const stored = async (key: string) => (JSON.parse(await readFile(join(root, key), 'utf8')) as { files: Files }).files;
  const served = async (path: string, t: string) => {
    const response = await get(path, t);
    return { text: await response.clone().text(), files: ((await response.json()) as { files: Files }).files };
  };

  it('serves the current observer to a build uploaded with an older one, and every other build as it was stored', async () => {
    const old = await publishBuild('g_old', 'b1', 'old art', RUNTIME, [
      { path: FRAME_OBSERVER_FILE, bytes: Buffer.from(OLD) },
    ]);
    const t = token('g_old');
    const before = await stored(old.files);
    const { text, files } = await served('/g/g_old/b1/files.json', t);
    // Only the observer's entry changes; the build's own files keep their bytes and their objects.
    expect(files[FRAME_OBSERVER_FILE]).toEqual({ key: current, bytes: Buffer.byteLength(FRAME_OBSERVER) });
    const others = (list: Files) => JSON.stringify({ ...list, [FRAME_OBSERVER_FILE]: undefined });
    expect(others(files)).toBe(others(before));
    // Its key is the hash of what is served, which the app checks.
    const script = await get(`/g/g_old/b1/${current}`, t);
    expect(script.headers.get('content-type')).toBe('text/javascript');
    expect(sha(await script.text())).toBe(current.slice(0, 64));
    // The app asks with the hash of the list it keeps: the one it got here, or the stored one from before the change.
    expect(await status(`/g/g_old/b1/files.json?have=${sha(text)}`, t)).toBe(204);
    expect(await status(`/g/g_old/b1/files.json?have=${old.files.slice(0, 64)}`, t)).toBe(200);
    // A frame that read the stored list before the switch still loads the build's own observer.
    const own = await get(`/g/g_old/b1/${before[FRAME_OBSERVER_FILE]!.key}`, t);
    expect(await own.text()).toBe(OLD);

    // A build uploaded with the current observer is served as it was stored, so an older Worker loads it too.
    const now = await publishBuild('g_now', 'b1', 'new art', RUNTIME, [
      { path: FRAME_OBSERVER_FILE, bytes: Buffer.from(FRAME_OBSERVER) },
    ]);
    const tNow = token('g_now');
    const { text: nowText } = await served('/g/g_now/b1/files.json', tNow);
    expect(nowText).toBe(await readFile(join(root, now.files), 'utf8'));
    expect(await status(`/g/g_now/b1/files.json?have=${now.files.slice(0, 64)}`, tNow)).toBe(204);
    // The bucket holds the observer that the stored list names: a Worker from before this change serves it from there.
    expect((await stored(now.files))[FRAME_OBSERVER_FILE]!.key).toBe(current);
    expect(await readFile(join(root, current), 'utf8')).toBe(FRAME_OBSERVER);

    // A build without an observer is served exactly as it was stored.
    const { text: plain } = await served('/g/g_private/b1/files.json', token('g_private'));
    expect(plain).toBe(await readFile(join(root, secret.files), 'utf8'));
    expect(await status(`/g/g_private/b1/${current}`, token('g_private'))).toBe(404);
  });
});
