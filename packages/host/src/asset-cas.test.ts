import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { blobResponse, hashForPath, planIndex } from './asset-cas.js';
import { serveAssetPort } from './asset-broker.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer;

class Port {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  postMessage = vi.fn((message: { id?: string; status?: number; nonce?: string }) => {
    if (message.status === 200 || message.status === 206)
      void Promise.resolve().then(() => this.receive({ ack: message.id, nonce: message.nonce }));
  });
  start = vi.fn();
  close = vi.fn();
  receive(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

function memoryCaches() {
  const store = new Map<string, Response>();
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => {
      store.set(key, new Response(await response.arrayBuffer(), { headers: response.headers }));
    },
    delete: async (key: string) => store.delete(key),
  };
  vi.stubGlobal('caches', { open: async () => cache });
  return store;
}

/** A build server: `files` per build, each listed in that build's plan unless `unplanned`. */
function serveBuilds(
  builds: Record<string, Record<string, string>>,
  options: { transformed?: string; noPlan?: boolean; sizes?: Record<string, number> } = {},
) {
  const fetched: string[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const [, build, path] = /^\/api\/v1\/artifacts\/bytes\/game\/([^/]+)\/(.+)$/u.exec(url)!;
    fetched.push(`${build}/${path}`);
    const files = builds[build!]!;
    if (path === 'assets/cache-plan.json' && !options.noPlan)
      return new Response(
        JSON.stringify({
          entries: Object.entries(files).map(([file, text]) => ({
            url: `../${file}`,
            sourcePath: file,
            sha256: sha(text),
            bytes: options.sizes?.[file] ?? text.length,
          })),
        }),
        { headers: { 'x-ogm-transformed-integrity': 'identity' } },
      );
    const text = files[path!];
    if (text === undefined) return new Response('missing', { status: 404 });
    const range = new Headers(init?.headers).get('range');
    if (range) {
      fetched[fetched.length - 1] += ` ${range}`;
      const [, first, last] = /^bytes=(\d+)-(\d+)$/u.exec(range)!;
      return new Response(text.slice(Number(first), Number(last) + 1), {
        status: 206,
        headers: {
          'content-range': `bytes ${first}-${last}/${text.length}`,
          'x-ogm-transformed-integrity': 'identity',
        },
      });
    }
    return new Response(text, {
      headers: {
        'x-ogm-asset-content-type': 'image/png',
        'x-ogm-transformed-integrity': path === options.transformed ? 'unverifiable' : 'identity',
      },
    });
  });
  vi.stubGlobal('fetch', fetch);
  return fetched;
}

async function load(build: string, paths: string[], limits: Parameters<typeof serveAssetPort>[3] = {}) {
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', build, limits);
  const bodies: Record<string, string> = {};
  // Like the SDK loader, the game asks for its plan before its files.
  for (const [index, path] of ['assets/cache-plan.json', ...paths].entries()) {
    const id = `${build}-${index}`;
    port.receive({ id, path });
    await vi.waitFor(() =>
      expect(port.postMessage.mock.calls.some(([message]) => message.id === id && message.status)).toBe(true),
    );
    const [message] = port.postMessage.mock.calls.find(
      ([message]) => message.id === id && message.status,
    )! as unknown as [{ status: number; body?: ArrayBuffer }];
    bodies[path] = message.body ? new TextDecoder().decode(message.body) : String(message.status);
  }
  // Let the background store finish before the next load.
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop();
  delete bodies['assets/cache-plan.json'];
  return bodies;
}

afterEach(() => vi.unstubAllGlobals());

it('maps plan entries to request paths, keeping only hashes the plan lists', () => {
  const a = sha('a');
  const b = sha('b');
  const index = planIndex(
    json({
      entries: [
        { url: `/a/${a}.png`, sourcePath: 'assets/hero-12345678.png', sha256: a },
        { url: './assets/café theme.ogg', sha256: b },
        { url: '/g/game/build/assets/same.bin', sha256: b },
        { url: 'https://elsewhere.test/x.bin', sha256: sha('x') },
        { url: 'clash.bin', sourcePath: 'clash.bin', sha256: a },
        { url: '../clash.bin', sha256: b },
      ],
    }),
    'game',
    'build',
  );
  expect(hashForPath(index, `a/${a}.png`)).toBe(a);
  expect(hashForPath(index, 'assets/hero-12345678.png')).toBe(a);
  expect(hashForPath(index, 'assets/caf%C3%A9%20theme.ogg')).toBe(b);
  expect(hashForPath(index, 'assets/same.bin')).toBe(b);
  expect(hashForPath(index, `a/${sha('unlisted')}.png`)).toBeUndefined();
  expect(hashForPath(index, 'clash.bin')).toBeUndefined();
  expect(hashForPath(null, `a/${a}.png`)).toBeUndefined();
  expect(planIndex(new TextEncoder().encode('not json').buffer, 'game', 'build')).toBeNull();
});

it('slices ranges from stored bytes', async () => {
  const blob = { body: new TextEncoder().encode('0123456789').buffer, type: 'audio/ogg' };
  const full = blobResponse(blob);
  expect([full.status, full.headers.get('content-length'), await full.text()]).toEqual([200, '10', '0123456789']);
  const part = blobResponse(blob, 'bytes=2-4');
  expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-4/10', '234']);
  expect(await blobResponse(blob, 'bytes=-3').text()).toBe('789');
  expect(await blobResponse(blob, 'bytes=8-').text()).toBe('89');
  expect(blobResponse(blob, 'bytes=10-').status).toBe(416);
});

it('a reload fetches nothing, and a new version fetches only its plan and the changed hash', async () => {
  memoryCaches();
  const v1 = { 'assets/big.bin': 'big'.repeat(1000), 'assets/tex.png': 'texture v1', 'game.js': 'run()' };
  const v2 = { ...v1, 'assets/tex.png': 'texture v2' };
  const fetched = serveBuilds({ v1, v2 });
  const paths = ['game.js', 'assets/big.bin', 'assets/tex.png'];

  expect(await load('v1', paths)).toEqual(v1);
  expect(fetched.splice(0)).toEqual(['v1/assets/cache-plan.json', ...paths.map((path) => `v1/${path}`)]);

  // The plan is kept per build too (#3356): a second open downloads no game file at all.
  expect(await load('v1', paths)).toEqual(v1);
  expect(fetched.splice(0)).toEqual([]);

  expect(await load('v2', paths)).toEqual(v2);
  expect(fetched.splice(0)).toEqual(['v2/assets/cache-plan.json', 'v2/assets/tex.png']);

  // Rolling back needs nothing new either.
  expect(await load('v1', paths)).toEqual(v1);
  expect(fetched.splice(0)).toEqual([]);
});

it('serves the game its plan from the broker copy and shares one fetch between concurrent requests', async () => {
  memoryCaches();
  const fetched = serveBuilds({ v1: { 'assets/big.bin': 'big' } });
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'v1');
  port.receive({ id: 'plan', path: 'assets/cache-plan.json' });
  for (const id of ['one', 'two']) port.receive({ id, path: 'assets/big.bin' });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.filter(([message]) => message.status === 200)).toHaveLength(3),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(fetched).toEqual(['v1/assets/cache-plan.json', 'v1/assets/big.bin']);
  stop();
});

it('serves a build without a plan from the network after one probe, storing nothing', async () => {
  const store = memoryCaches();
  const fetched = serveBuilds({ v1: { 'game.js': 'run()' } }, { noPlan: true });
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'v1');
  port.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetched).toEqual(['v1/assets/cache-plan.json', 'v1/game.js']);
  expect(store.size).toBe(0);
  stop();
});

it('refetches a corrupt entry, never stores transformed bytes, and skips the store for previews', async () => {
  const store = memoryCaches();
  const files = { 'assets/big.bin': 'big', 'scoped.js': 'rewritten' };
  const fetched = serveBuilds({ v1: files }, { transformed: 'scoped.js' });
  await load('v1', ['assets/big.bin', 'scoped.js']);
  const blobs = [...store.keys()].filter((key) => !key.includes('/plan/'));
  expect(blobs).toHaveLength(1);
  const [key] = blobs;
  store.set(key!, new Response('corrupt', { headers: { 'x-ogm-stored-at': String(Date.now()) } }));
  fetched.length = 0;
  expect(await load('v1', ['assets/big.bin', 'scoped.js'])).toEqual(files);
  expect(fetched).toEqual(['v1/assets/big.bin', 'v1/scoped.js']);

  const preview = 'preview-12345678-1234-1234-1234-123456789abc';
  serveBuilds({ [preview]: files });
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', preview, { previewTicket: '1' });
  port.receive({ id: 'one', path: 'assets/big.bin' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.id === 'one')).toBe(true));
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
    `/api/v1/artifacts/preview-bytes/game/1/${preview}/assets/big.bin`,
  ]);
  stop();
});

async function ranged(build: string, path: string, range: string) {
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', build);
  port.receive({ id: 'r', path, range });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status)).toBe(true));
  const [message] = port.postMessage.mock.calls.find(([message]) => message.status)! as unknown as [
    { status: number; headers: Record<string, string>; body: ArrayBuffer },
  ];
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop();
  return [message.status, message.headers['content-range'], new TextDecoder().decode(message.body)];
}

// #3356: WebKit reads audio and video by range, so a ranged miss that is only passed through is never stored and a
// 5 MB loading track downloaded again on every open.
it('fetches a ranged miss whole once, stores it, and answers every later range from the device', async () => {
  memoryCaches();
  const music = 'music'.repeat(20);
  const fetched = serveBuilds({ v1: { 'media/music.mp3': music } });
  expect(await ranged('v1', 'media/music.mp3', 'bytes=0-1')).toEqual([206, `bytes 0-1/${music.length}`, 'mu']);
  expect(fetched.splice(0)).toEqual(['v1/assets/cache-plan.json', 'v1/media/music.mp3']);
  expect(await ranged('v1', 'media/music.mp3', 'bytes=5-9')).toEqual([206, `bytes 5-9/${music.length}`, 'music']);
  expect(fetched).toEqual([]);
});

it('keeps streaming a large file by range instead of downloading it whole', async () => {
  memoryCaches();
  const fetched = serveBuilds({ v1: { 'media/trailer.mp4': 'trailer' } }, { sizes: { 'media/trailer.mp4': 64 << 20 } });
  expect(await ranged('v1', 'media/trailer.mp4', 'bytes=0-1')).toEqual([206, 'bytes 0-1/7', 'tr']);
  expect(fetched).toEqual(['v1/assets/cache-plan.json', 'v1/media/trailer.mp4 bytes=0-1']);
});

it('falls back to the ranged request, storing nothing, when the whole file is transformed or not the planned size', async () => {
  const store = memoryCaches();
  const fetched = serveBuilds(
    { v1: { 'media/a.mp3': 'aaaaaaaaaa', 'media/b.mp3': 'bbbbbbbbbb' } },
    { transformed: 'media/a.mp3', sizes: { 'media/b.mp3': 20 } },
  );
  expect(await ranged('v1', 'media/a.mp3', 'bytes=0-1')).toEqual([206, 'bytes 0-1/10', 'aa']);
  // The plan says 20 bytes and 10 arrive: a cut-off download must not answer the range.
  expect(await ranged('v1', 'media/b.mp3', 'bytes=8-15')).toEqual([206, 'bytes 8-15/10', 'bb']);
  expect(fetched).toEqual([
    'v1/assets/cache-plan.json',
    'v1/media/a.mp3',
    'v1/media/a.mp3 bytes=0-1',
    'v1/media/b.mp3',
    'v1/media/b.mp3 bytes=8-15',
  ]);
  expect([...store.keys()].filter((key) => !key.includes('/plan/'))).toEqual([]);
});

it('downloads a kept plan again once it is a year old', async () => {
  const store = memoryCaches();
  const fetched = serveBuilds({ v1: { 'game.js': 'run()' } });
  await load('v1', ['game.js']);
  const [key] = [...store.keys()].filter((name) => name.includes('/plan/'));
  const kept = store.get(key!)!;
  store.set(
    key!,
    new Response(await kept.clone().arrayBuffer(), {
      headers: { 'x-ogm-stored-at': String(Date.now() - 366 * 864e5) },
    }),
  );
  fetched.length = 0;
  expect(await load('v1', ['game.js'])).toEqual({ 'game.js': 'run()' });
  expect(fetched).toEqual(['v1/assets/cache-plan.json']);
});

const CDN = 'https://cdn.example.test/';

/** Serves `objects` (key → body, or a status) at `CDN`, and every other URL from the build server mock. */
function serveCdn(objects: Record<string, string | number>) {
  const nuc = vi.mocked(fetch);
  const cdn: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.startsWith(CDN)) return nuc(url, init);
      cdn.push(`${url.slice(CDN.length)} ${init?.credentials}`);
      const body = objects[url.slice(CDN.length)];
      if (typeof body !== 'string') return new Response(null, { status: body ?? 404 });
      return new Response(body, { headers: { 'content-type': 'image/png' } });
    }),
  );
  return cdn;
}

// #3307: hashed blobs come from the CDN, so a second device puts no load on the NUC; the NUC still answers whatever the
// CDN cannot, and the device cache (#3009) keeps the verified bytes either way.
it('reads planned shared blobs from the CDN without cookies, verifies and stores them, and keeps text on the NUC', async () => {
  memoryCaches();
  const tex = `a/${sha('texture')}.png`;
  const script = `a/${sha('run()')}.js`;
  const files = { [tex]: 'texture', [script]: 'run()', 'assets/level.bin': 'level' };
  const fetched = serveBuilds({ v1: files });
  const cdn = serveCdn({ [tex.slice(2)]: 'texture', [script.slice(2)]: 'run()' });
  const paths = [tex, script, 'assets/level.bin'];

  expect(await load('v1', paths, { cdnRoot: CDN })).toEqual(files);
  expect(cdn).toEqual([`${tex.slice(2)} omit`]);
  expect(fetched.splice(0)).toEqual(['v1/assets/cache-plan.json', `v1/${script}`, 'v1/assets/level.bin']);

  cdn.length = 0;
  expect(await load('v1', paths, { cdnRoot: CDN })).toEqual(files);
  expect([...cdn, ...fetched]).toEqual([]);
});

it('falls back to the NUC when the CDN refuses, misses or sends bytes that are not the planned hash', async () => {
  const store = memoryCaches();
  const [refused, missing, wrong, after] = ['refused', 'missing', 'wrong', 'after'].map((text) => `a/${sha(text)}.png`);
  const files = { [refused!]: 'refused', [missing!]: 'missing', [wrong!]: 'wrong', [after!]: 'after' };
  const fetched = serveBuilds({ v1: files });
  const cdn = serveCdn({ [refused!.slice(2)]: 403, [wrong!.slice(2)]: 'WRONG', [after!.slice(2)]: 'after' });

  // Each failure in its own frame, so every kind reaches the CDN once.
  for (const path of [refused!, missing!, wrong!])
    expect(await load('v1', [path], { cdnRoot: CDN })).toEqual({ [path]: files[path] });
  expect(cdn).toHaveLength(3);
  expect(fetched.splice(0)).toEqual(['v1/assets/cache-plan.json', `v1/${refused}`, `v1/${missing}`, `v1/${wrong}`]);
  expect([...store.keys()].filter((key) => !key.includes('/plan/'))).toHaveLength(3);
});

// A CDN that stalls costs 8 s per file; one failure sends the rest of the frame straight to the NUC.
it('stops asking the CDN for the rest of a frame after one failure', async () => {
  memoryCaches();
  const [first, second] = ['first', 'second'].map((text) => `a/${sha(text)}.png`);
  const fetched = serveBuilds({ v1: { [first!]: 'first', [second!]: 'second' } });
  const cdn = serveCdn({ [first!.slice(2)]: 503, [second!.slice(2)]: 'second' });
  expect(await load('v1', [first!, second!], { cdnRoot: CDN })).toEqual({ [first!]: 'first', [second!]: 'second' });
  expect(cdn).toEqual([`${first!.slice(2)} omit`]);
  expect(fetched).toEqual(['v1/assets/cache-plan.json', `v1/${first}`, `v1/${second}`]);
});

// #3324: a private build's blobs need the play token the games Worker checks.
it('adds the play token to each CDN read', async () => {
  memoryCaches();
  const tex = `a/${sha('texture')}.png`;
  serveBuilds({ v1: { [tex]: 'texture' } });
  const cdn = serveCdn({ [`${tex.slice(2)}?t=tok%2Fen`]: 'texture' });
  expect(await load('v1', [tex], { cdnRoot: CDN, cdnToken: () => 'tok/en' })).toEqual({ [tex]: 'texture' });
  expect(cdn).toEqual([`${tex.slice(2)}?t=tok%2Fen omit`]);
});

it('refuses a CDN root that is not an https directory', () => {
  for (const cdnRoot of [
    'http://cdn.example.test/',
    'https://cdn.example.test/x',
    'https://cdn.example.test/?a=1',
    'https://cdn.example.test/#a',
  ])
    expect(() => serveAssetPort(new Port() as unknown as MessagePort, 'game', 'v1', { cdnRoot })).toThrow(
      'invalid asset CDN root',
    );
});

it('hands back the hash when a request stops during a CDN read, so the next load of that file finishes', async () => {
  memoryCaches();
  const tex = `a/${sha('texture')}.png`;
  serveBuilds({ v1: { [tex]: 'texture' } });
  const nuc = vi.mocked(fetch);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) =>
      url.startsWith(CDN)
        ? new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () => reject(new Error())),
          )
        : nuc(url, init),
    ),
  );
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'v1', { cdnRoot: CDN, idleTimeoutMs: 50 });
  port.receive({ id: 'plan', path: 'assets/cache-plan.json' });
  port.receive({ id: 'stalled', path: tex });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.some(([message]) => message.id === 'stalled' && message.status)).toBe(true),
  );
  stop();
  serveBuilds({ v1: { [tex]: 'texture' } });
  expect(await load('v1', [tex])).toEqual({ [tex]: 'texture' });
});

it('answers a small ranged read from a whole CDN copy, leaving the NUC alone', async () => {
  memoryCaches();
  const music = `a/${sha('music'.repeat(20))}.mp3`;
  const fetched = serveBuilds({ v1: { [music]: 'music'.repeat(20) } });
  const cdn = serveCdn({ [music.slice(2)]: 'music'.repeat(20) });
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'v1', { cdnRoot: CDN });
  port.receive({ id: 'r', path: music, range: 'bytes=5-9' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status)).toBe(true));
  const [message] = port.postMessage.mock.calls.find(([message]) => message.status)! as unknown as [
    { status: number; body: ArrayBuffer },
  ];
  stop();
  expect([message.status, new TextDecoder().decode(message.body)]).toEqual([206, 'music']);
  expect(cdn).toHaveLength(1);
  expect(fetched).toEqual(['v1/assets/cache-plan.json']);
});
