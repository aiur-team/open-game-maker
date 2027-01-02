import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { serveAssetPort } from './asset-broker.js';
import { cdnFrameFiles } from './asset-cdn-files.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** The real clock, for a test that fakes the page's timers: hashing and streams need it. */
const rest = globalThis.setTimeout;
const ROOT = 'https://games.example.test/g/game/b1/';
const API = 'https://api.example.test';
const BINDING = `frame.${'a'.repeat(43)}`;

/** The games Worker: `files` by path, and every request it got, without the token. */
function worker(files: Record<string, string>, rewritten: Record<string, string> = {}) {
  const list = JSON.stringify({
    version: 1,
    files: Object.fromEntries(
      Object.entries(files).map(([path, text]) => [
        path,
        { key: `${sha(text)}.bin`, bytes: text.length, ...(rewritten[path] ? { integrity: rewritten[path] } : {}) },
      ]),
    ),
  });
  const objects = new Map(Object.values(files).map((text) => [`${sha(text)}.bin`, text]));
  const asked: string[] = [];
  const state = {
    ...{ list, token: 'token-1', refuse: 0, hold: Promise.resolve(), offline: false, restarting: false },
    /** A newer version came out: the API registers only a frame that shows its play token. */
    replaced: false,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (state.offline) throw new TypeError('offline');
      const url = new URL(input);
      if (url.origin === API) {
        asked.push(`API ${url.pathname.split('/').at(-1)}`);
        if (init?.method === 'POST') {
          const { held } = JSON.parse(String(init.body)) as { held?: string };
          if (held) asked.push(`with ${held}`);
          if (state.restarting) return new Response(null, { status: 503 });
          if (state.replaced && held !== state.token) return new Response(null, { status: 404 });
          return Response.json({ binding: BINDING, renewInMs: 3_600_000 });
        }
        const bound = new Headers(init?.headers).get('x-ogm-frame-binding') === BINDING;
        return new Response('from the games host', { status: bound ? 200 : 404 });
      }
      expect(init?.credentials).toBe('omit');
      const name = url.href.slice(ROOT.length).split('?')[0]!;
      asked.push(name);
      if (url.searchParams.get('t') !== state.token || state.refuse-- > 0) return new Response(null, { status: 403 });
      if (name === 'files.json')
        return url.searchParams.get('have') === sha(state.list)
          ? new Response(null, { status: 204 })
          : new Response(state.list);
      await state.hold;
      const text = objects.get(name);
      return text === undefined
        ? new Response(null, { status: 404 })
        : new Response(text, { headers: { 'content-type': 'image/png' } });
    }),
  );
  return { asked, state };
}

const token = () => Promise.resolve('token-1');
/** The files of a build, asked for the way the broker does. */
async function open(play: (renew: boolean) => Promise<string | undefined> = token, progress = vi.fn(), build = 'b1') {
  const files = await cdnFrameFiles(ROOT.replace('b1', build), `files/game/${build}`, play);
  const signal = new AbortController().signal;
  return async (path: string, range?: string) => {
    const request = { path, limit: 1000, ...(range ? { range } : {}) };
    return (await files!(request, new Headers(), signal, progress)).response!;
  };
}
/** A running game: the real broker with the Worker's files. `read` asks the way the frame does. */
async function run() {
  type Message = { id?: string; status?: number; nonce?: string; body?: ArrayBuffer };
  const port = {
    onmessage: null as ((event: { data: object }) => void) | null,
    postMessage: vi.fn(({ id, nonce }: Message) => {
      if (nonce) queueMicrotask(() => port.onmessage?.({ data: { ack: id, nonce } }));
    }),
    start: () => undefined,
    close: () => undefined,
  };
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'b1', {
    files: (await cdnFrameFiles(ROOT, 'files/game/b1', token))!,
    frameBinding: true,
    playToken: token,
    assetApiUrl: (path) => API + path,
  });
  let sent = 0;
  const read = async (path: string) => {
    const asked = String((sent += 1));
    port.onmessage!({ data: { id: asked, path, limit: 1000 } });
    return vi.waitFor(() => {
      const answer = port.postMessage.mock.calls.find(([{ id, status }]) => id === asked && status)![0];
      return `${answer.status} ${new TextDecoder().decode(answer.body)}`;
    });
  };
  return { read, stop };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  const store = new Map<string, Response>();
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      store.set(key, new Response(await response.arrayBuffer(), { headers: response.headers }));
    },
    delete: async (key: string) => store.delete(key),
  };
  vi.stubGlobal('caches', { open: async () => cache });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('downloads each file once: none on the next visit, and only the changed ones of the next version', async () => {
  const { asked } = worker(
    { 'index.html': 'page', 'a/hero.png': 'hero', 'copy.png': 'hero' },
    { 'index.html': 'proof' },
  );
  const progress = vi.fn();
  const files = await open(token, progress);
  const [page, ...heroes] = await Promise.all([
    files('index.html'),
    // One hash under two paths, asked for at once.
    files('a/hero.png'),
    files('copy.png'),
  ]);
  expect([page!.status, await page!.text(), page!.headers.get('x-ogm-transformed-integrity')]).toEqual([
    200,
    'page',
    'proof',
  ]);
  for (const hero of heroes)
    expect([
      await hero.text(),
      hero.headers.get('x-ogm-transformed-integrity'),
      hero.headers.get('x-ogm-asset-content-type'),
    ]).toEqual(['hero', 'identity', 'image/png']);
  expect(progress).toHaveBeenCalledWith(4, 4);
  expect(asked).toEqual(['files.json', `${sha('page')}.bin`, `${sha('hero')}.bin`]);
  await settle();

  asked.length = 0;
  const again = await open();
  expect(await (await again('index.html')).text()).toBe('page');
  const part = await again('a/hero.png', 'bytes=1-2');
  expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 1-2/4', 'er']);
  expect(asked).toEqual(['files.json']);

  const next = worker({ 'index.html': 'new page', 'a/hero.png': 'hero', 'copy.png': 'hero' });
  const newer = await open(token, progress, 'b2');
  for (const path of ['index.html', 'a/hero.png', 'copy.png']) expect((await newer(path)).status).toBe(200);
  expect(next.asked).toEqual(['files.json', `${sha('new page')}.bin`]);
});

it('gives each version its own script under a name that both share, whichever ran last (#4124)', async () => {
  const lazy = 'assets/lazy.chunk.js';
  const main = 'assets/index.chunk.js';
  const versions = { b1: { [main]: 'run 1', [lazy]: 'lazy' }, b2: { [main]: 'run 2', [lazy]: 'lazy' } };
  const asked: string[][] = [];
  for (const build of ['b1', 'b2', 'b1'] as const) {
    const server = worker(versions[build]);
    const files = await open(token, vi.fn(), build);
    for (const [path, text] of Object.entries(versions[build])) expect(await (await files(path)).text()).toBe(text);
    await settle();
    asked.push(server.asked);
  }
  // The device keeps scripts by hash: the new version downloads the changed one alone, and going back downloads none.
  expect(asked).toEqual([
    ['files.json', `${sha('run 1')}.bin`, `${sha('lazy')}.bin`],
    ['files.json', `${sha('run 2')}.bin`],
    ['files.json'],
  ]);
});

it('takes a new list as soon as the build was uploaded again', async () => {
  const { state } = worker({ 'audio.js': 'old' });
  await open();
  await settle();
  const next = JSON.parse(state.list) as { files: Record<string, { bytes: number }> };
  next.files['audio.js']!.bytes = 5000;
  state.list = JSON.stringify(next);
  const files = await open();
  // The new size is over the limit: the frame asks again with a higher one.
  expect((await files('audio.js')).status).toBe(413);
});

it('answers only what the list names', async () => {
  const { asked } = worker({ 'index.html': 'page' });
  const files = await open();
  for (const path of ['other.js', 'constructor', `a/${sha('page')}.bin`]) expect((await files(path)).status).toBe(404);
  expect(asked).toEqual(['files.json']);
});

it('asks for a new play token after a refused read, and gives up on the Worker when that fails too', async () => {
  const { asked, state } = worker({ 'index.html': 'page', 'gone.png': 'gone' });
  const renewals: boolean[] = [];
  let current = 'token-1';
  const files = await open(async (renew) => {
    renewals.push(renew);
    if (renew) current = state.token;
    return current;
  });
  state.token = 'token-2';
  expect(await (await files('index.html')).text()).toBe('page');
  expect(renewals).toEqual([false, false, true]);

  state.refuse = 2;
  asked.length = 0;
  expect(await files('gone.png')).toBeUndefined();
  // A Worker that is down must not cost a wait per file. What the device has still comes from there.
  expect(await files('gone.png')).toBeUndefined();
  expect(asked).toHaveLength(2);
  expect(await (await files('index.html')).text()).toBe('page');
});

it('lets a running game go on from the games host when the Worker stops giving files', async () => {
  const { asked, state } = worker({ 'index.html': 'start', 'hero.png': 'enemy', 'song.mp3': 'song' });
  const { read, stop } = await run();
  expect(await read('index.html')).toBe('200 start');
  // While the Worker answers, the API is not even asked to bind the frame.
  expect(asked).toEqual(['files.json', `${sha('start')}.bin`]);

  state.refuse = 2;
  asked.length = 0;
  expect(await read('hero.png')).toBe('200 from the games host');
  expect(await read('song.mp3')).toBe('200 from the games host');
  const hero = `${sha('enemy')}.bin`;
  expect(asked).toEqual([hero, hero, 'API frame-bindings', 'API hero.png', 'API song.mp3']);
  stop();
});

it('goes on from the games host after a newer version came out, with the play token it has (#3830)', async () => {
  const { asked, state } = worker({ 'index.html': 'start', 'hero.png': 'enemy', 'song.mp3': 'song' });
  const { read, stop } = await run();
  expect(await read('index.html')).toBe('200 start');
  state.refuse = 2;
  state.replaced = true;
  asked.length = 0;
  expect(await read('hero.png')).toBe('200 from the games host');
  expect(await read('song.mp3')).toBe('200 from the games host');
  expect(asked.slice(2)).toEqual([
    ...['API frame-bindings', 'API frame-bindings', 'with token-1'],
    ...['API hero.png', 'API song.mp3'],
  ]);
  stop();
});

it('goes on after a short loss of the connection: from the games host, and a minute later from the Worker', async () => {
  const files = { 'index.html': 'home', 'boss.png': 'boss', 'map.png': 'map', 'song.mp3': 'theme', 'end.png': 'end' };
  const { state } = worker(files);
  const { read, stop } = await run();
  expect(await read('index.html')).toBe('200 home');

  state.offline = true;
  // The second one waits for the first one's download. That one fails, and nobody may wait for good.
  expect(await Promise.all([read('boss.png'), read('boss.png')])).toEqual(['503 ', '503 ']);
  state.offline = false;
  // Not registered yet is a 503 too: the SDK asks again after one, and never after a 404.
  state.restarting = true;
  expect(await read('boss.png')).toBe('503 ');
  state.restarting = false;
  expect(await read('boss.png')).toBe('200 from the games host');

  const minuteLater = performance.now() + 60_000;
  vi.spyOn(performance, 'now').mockReturnValue(minuteLater);
  let arrive = () => undefined as void;
  state.hold = new Promise((resolve) => (arrive = resolve));
  const map = read('map.png');
  // Only one file tries the Worker again. The others do not wait for what it finds.
  expect(await read('song.mp3')).toBe('200 from the games host');
  arrive();
  expect(await map).toBe('200 map');
  expect(await read('end.png')).toBe('200 end');
  stop();
});

// #3800: on a slow line the broker ends a request that is silent for 30 s, also one that waits for another's download.
it.each([
  ['the whole file, asked for later', undefined, true],
  ['the whole file, asked for at once', undefined, false],
  ['a range, asked for later', 'bytes=1-2', true],
  ['a range, asked for at once', 'bytes=1-2', false],
])('shows a sign of life while another request downloads the same file: %s', async (name, range, later) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const { asked, state } = worker({ 'slow.bin': `slow ${name}` });
  let arrive = () => undefined as void;
  state.hold = new Promise((resolve) => (arrive = resolve));
  const progress = vi.fn();
  const [first, second] = [await open(), await open(token, progress)];
  const one = first('slow.bin');
  if (later) await vi.waitFor(() => expect(asked).toHaveLength(3));
  const two = second('slow.bin', range);
  await settle();
  vi.advanceTimersByTime(29_000);
  expect(progress).toHaveBeenCalledTimes(5);
  arrive();
  expect(await (await one).text()).toBe(`slow ${name}`);
  expect(await (await two).text()).toBe(range ? 'lo' : `slow ${name}`);
  expect(asked.filter((file) => file !== 'files.json')).toHaveLength(1);
  vi.useRealTimers();
});

it('asks once for a file that is saved while another request still looks for it on the device', async () => {
  const { asked, state } = worker({ 'hero.png': 'once' });
  const files = await open();
  let arrive = () => undefined as void;
  state.hold = new Promise((resolve) => (arrive = resolve));
  const first = files('hero.png');
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  // From now on the device answers with what it held when it was asked, but only after the first one is saved.
  const device = await caches.open('');
  const match = device.match;
  let answer = () => undefined as void;
  const slow = new Promise<void>((resolve) => (answer = resolve));
  device.match = async (key) => {
    const found = await match(key);
    await slow;
    return found;
  };
  const second = files('hero.png');
  await settle();
  arrive();
  await first;
  await settle();
  answer();
  expect(await (await second).text()).toBe('once');
  expect(asked).toHaveLength(2);
});

// #3843: the list a device keeps is asked for before anything else, so a silent storage would hold up the whole start.
it.each(['open', 'match', 'put'])('starts a game from the Worker when the storage never answers: %s', async (call) => {
  worker({ 'index.html': 'page', 'hero.png': 'hero' });
  const never = () => new Promise<never>(() => undefined);
  const device = { ...(await caches.open('')), [call]: never };
  vi.stubGlobal('caches', { open: call === 'open' ? never : async () => device });
  // The silence is remembered for one visit, so this is a new one.
  vi.resetModules();
  const page = await import('./asset-cdn-files.js');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const signal = new AbortController().signal;
  let texts: string[] | undefined;
  void page.cdnFrameFiles(ROOT, 'files/game/b1', token).then(async (files) => {
    const read = async (path: string) => (await files!({ path, limit: 1000 }, new Headers(), signal)).response!.text();
    texts = [await read('index.html'), ...(await Promise.all([read('hero.png'), read('hero.png')]))];
  });
  let waited = 0;
  for (; !texts && waited < 30_000; waited += 250) {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => rest(resolve, 1));
    await vi.advanceTimersByTimeAsync(250);
  }
  vi.useRealTimers();
  expect(texts).toEqual(['page', 'hero', 'hero']);
  expect(waited).toBeLessThanOrEqual(3_000);
});

it('refuses bytes that are not the listed hash', async () => {
  const { state } = worker({ 'index.html': 'page' });
  state.list = state.list.replace(sha('page'), sha('other'));
  const files = await open();
  expect(await files('index.html')).toBeUndefined();
});

it('says so when the Worker does not hold the build, or there is no token for it', async () => {
  const { state } = worker({});
  expect(await cdnFrameFiles(ROOT, 'files/game/b1', async () => undefined)).toBeNull();
  state.refuse = 2;
  expect(await cdnFrameFiles(ROOT, 'files/game/b1', token)).toBeNull();
});
