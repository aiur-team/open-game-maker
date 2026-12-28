import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const worker = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8');

describe('service worker shell', () => {
  it('keeps separate deploy and durable asset caches', () => {
    expect(worker).toContain("const BUILD = '__BUILD__'");
    expect(worker).toContain("CACHE = 'ogm-' + BUILD");
    expect(worker).toContain("ASSETS = 'ogm-assets'");
  });

  it("removes only an older app's code on an update, and keeps the games' files and the prototype's", async () => {
    const store = readFileSync(resolve(process.cwd(), '../../packages/host/src/asset-cas.ts'), 'utf8');
    const games = /CACHE_NAME = '([^']+)'/u.exec(store)![1]!;
    const handlers = new Map<string, (event: unknown) => void>();
    // Safari's storage sometimes never answers (#3844). The new worker takes over all the same.
    const remove = vi.fn(() => new Promise(() => undefined));
    const claim = vi.fn();
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    runInNewContext(worker, {
      setTimeout,
      self: {
        addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
        clients: { claim },
      },
      caches: {
        keys: () =>
          Promise.resolve(['ogm-1796900000', 'ogm-__BUILD__', 'ogm-assets', games, 'ogm-proto-assets', 'other']),
        delete: remove,
      },
    });
    handlers.get('activate')!({ waitUntil: () => undefined });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(remove.mock.calls).toEqual([['ogm-1796900000']]);
    expect(claim).toHaveBeenCalledOnce();
  });

  it('never handles API, auth, blob, or service-worker requests', () => {
    expect(worker).toContain("pathname.startsWith('/api/')");
    expect(worker).toContain("pathname.startsWith('/auth/')");
    expect(worker).toContain("pathname.startsWith('/blobs/')");
    expect(worker).toContain("pathname.endsWith('/sw.js')");
  });

  it('leaves an isolated play navigation to the network document loader', () => {
    const origin = 'https://app.example.test';
    const handlers = new Map<string, (event: unknown) => void>();
    runInNewContext(worker, {
      self: { addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler) },
      location: { origin },
      URL,
      fetch: vi.fn().mockResolvedValue(new Response('normal shell')),
    });
    const respondWith = vi.fn();
    const navigate = (path: string) =>
      handlers.get('fetch')!({ request: { method: 'GET', mode: 'navigate', url: origin + path }, respondWith });

    navigate('/g/game?wasmThreads=1');
    navigate('/_threaded/#target=%2Fg%2Fgame%3FwasmThreads%3D1');
    expect(respondWith).not.toHaveBeenCalled();
    navigate('/g/game/versions?wasmThreads=1');
    expect(respondWith).toHaveBeenCalledOnce();
  });

  it('keeps background asset refreshes alive until caching finishes', () => {
    expect(worker).toContain('event.waitUntil(network.catch');
  });

  it('leaves build marker requests on the network', () => {
    const handlers = new Map<string, (event: unknown) => void>();
    runInNewContext(worker, {
      URL,
      location: { origin: 'https://preview.example.test:8444' },
      self: { addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler) },
    });
    const respondWith = vi.fn();
    handlers.get('fetch')!({
      request: { method: 'GET', url: 'https://preview.example.test:8444/ogm-build.json' },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  });

  it('uses a stable notification tag for retries of the same push', () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const showNotification = vi.fn().mockResolvedValue(undefined);
    runInNewContext(worker, {
      self: {
        addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
        registration: { showNotification },
      },
    });
    handlers.get('push')!({
      data: { json: () => ({ id: 'n-1', title: 'Reviews are ready', url: '/all' }) },
      waitUntil: () => {},
    });
    expect(showNotification).toHaveBeenCalledWith(
      'Reviews are ready',
      expect.objectContaining({ tag: 'n-1', data: { url: '/all' } }),
    );
  });
});

const origin = 'https://app.example.test';
const never = () => new Promise<never>(() => undefined);
const page = { method: 'GET', mode: 'navigate', url: `${origin}/all` };
const script = { method: 'GET', mode: 'cors', url: `${origin}/assets/app.js` };
const picture = { method: 'GET', mode: 'no-cors', url: `${origin}/art/town.webp` };
type Call = 'open' | 'match' | 'put' | 'keys';

function start(answers: Partial<Record<Call, () => Promise<unknown>>> = {}) {
  vi.useFakeTimers();
  const handlers = new Map<string, (event: unknown) => void>();
  const kept = new Map<string, Response>();
  const asked: Call[] = [];
  const answer = async (call: Call) => {
    asked.push(call);
    await answers[call]?.();
  };
  const put = async ({ url }: { url: string }, response: Response) => {
    await answer('put');
    kept.set(url, response);
  };
  const claim = vi.fn();
  const fetched = vi.fn(async () =>
    Object.defineProperty(new Response('from the network'), 'type', { value: 'basic' }),
  );
  runInNewContext(worker, {
    URL,
    location: { origin },
    setTimeout,
    fetch: fetched,
    caches: {
      open: async () => (await answer('open'), { put, match: async () => (await answer('match'), undefined) }),
      match: async ({ url }: { url: string }) => (await answer('match'), kept.get(url)?.clone()),
      keys: async () => (await answer('keys'), []),
    },
    self: {
      addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
      clients: { claim },
    },
  });
  /** The body the app gets within `limit` ms, or undefined. */
  const ask = async (request: object, limit = 2_100, waitUntil: () => void = () => undefined) => {
    let body: string | undefined;
    const respondWith = (response: Promise<Response>) =>
      void response.then(async (found) => (body = await found.text()));
    handlers.get('fetch')!({ request, respondWith, waitUntil });
    await vi.advanceTimersByTimeAsync(limit);
    return body;
  };
  return { answers, asked, ask, claim, fetched, handlers };
}

describe('a storage that never answers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<Call>(['open', 'match', 'put'])('still opens the app when %s never answers', async (call) => {
    const { ask } = start({ [call]: never });
    for (const request of [page, script, picture]) expect(await ask(request)).toBe('from the network');
  });

  it('hands over the page before it is saved', async () => {
    expect(await start({ open: never }).ask(page, 0)).toBe('from the network');
  });

  it('waits once, then uses the storage again as soon as it answers', async () => {
    let wake!: () => void;
    const worker = start({ match: () => new Promise<void>((resolve) => (wake = resolve)) });
    await worker.ask(script);
    expect(await worker.ask(script, 0)).toBe('from the network');
    expect(worker.asked.filter((call) => call === 'match')).toHaveLength(1);

    worker.answers.match = undefined;
    wake();
    await vi.advanceTimersByTimeAsync(0);
    await worker.ask(script, 0);
    expect(worker.fetched).toHaveBeenCalledTimes(3);
    expect(await worker.ask(script, 0)).toBe('from the network');
    expect(worker.fetched).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['needs longer than two seconds', 3_000],
    ['missed one answer before', 0],
  ])('still opens the app offline when the storage %s', async (_name, wait) => {
    const { answers, ask, fetched } = start();
    for (const request of [script, picture]) await ask(request);
    if (!wait) {
      answers.match = never;
      await ask({ ...script, url: `${origin}/assets/other.js` });
    }
    answers.match = () => new Promise((resolve) => setTimeout(resolve, wait));
    fetched.mockRejectedValue(new TypeError('offline'));
    for (const request of [script, picture]) expect(await ask(request, 6_000)).toBe('from the network');
  });

  it('hands over the page where the browser refuses a late waitUntil', async () => {
    const { ask, fetched } = start();
    const refuse = () => {
      throw new Error('InvalidStateError');
    };
    expect(await ask(page, 0, refuse)).toBe('from the network');
    expect(await ask(script, 0, refuse)).toBe('from the network');
    await ask(script, 0);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('takes over the page when the old caches cannot be listed', async () => {
    const { claim, handlers } = start({ keys: never });
    handlers.get('activate')!({ waitUntil: () => undefined });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(claim).toHaveBeenCalledOnce();
  });
});

describe('a ranged read of app audio (#4524)', () => {
  const track = `${origin}/art/music/underground.mp3`;
  const file = Uint8Array.from({ length: 100 }, (_, index) => index);

  function serving(stored: boolean) {
    const handlers = new Map<string, (event: unknown) => void>();
    const kept = new Map<string, Response>();
    const put = vi.fn(
      async (request: { url: string } | string, response: Response) =>
        void kept.set(typeof request === 'string' ? request : request.url, response),
    );
    const fetched = vi.fn(async () =>
      Object.defineProperty(
        new Response(file.slice(0, 10), { status: 206, headers: { 'content-range': 'bytes 0-9/100' } }),
        'type',
        { value: 'basic' },
      ),
    );
    runInNewContext(worker, {
      URL,
      Headers,
      Response,
      location: { origin },
      setTimeout,
      fetch: fetched,
      caches: {
        open: async () => ({ put, match: async () => undefined }),
        match: async (request: { url: string } | string) => {
          const url = typeof request === 'string' ? request : request.url;
          if (stored && url === track)
            return new Response(file, { headers: { 'content-type': 'audio/mpeg', 'content-length': '100' } });
          return kept.get(url)?.clone();
        },
      },
      self: { addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler) },
    });
    const ask = async (range: string) => {
      let answer!: Promise<Response>;
      handlers.get('fetch')!({
        request: { method: 'GET', mode: 'cors', url: track, headers: new Headers({ range }) },
        respondWith: (response: Promise<Response>) => (answer = response),
        waitUntil: () => undefined,
      });
      return answer;
    };
    return { ask, fetched, kept, put };
  }

  it('cuts the asked bytes from the stored file, with a length the page can read', async () => {
    const { ask, fetched } = serving(true);
    const part = await ask('bytes=10-19');
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(part.headers.get('content-length')).toBe('10');
    expect(part.headers.get('content-type')).toBe('audio/mpeg');
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([...file.slice(10, 20)]);
    expect((await ask('bytes=95-')).headers.get('content-range')).toBe('bytes 95-99/100');
    expect((await ask('bytes=-5')).headers.get('content-range')).toBe('bytes 95-99/100');
    expect((await ask('bytes=90-500')).headers.get('content-range')).toBe('bytes 90-99/100');
    expect(fetched).not.toHaveBeenCalled();
  });

  it('answers a range past the end with 416 and the size', async () => {
    const { ask } = serving(true);
    const refused = await ask('bytes=100-120');
    expect(refused.status).toBe(416);
    expect(refused.headers.get('content-range')).toBe('bytes */100');
  });

  it('reads a piece it does not hold from the network, and keeps it for the next visit and offline', async () => {
    const { ask, fetched, kept } = serving(false);
    const part = await ask('bytes=0-9');
    expect(part.status).toBe(206);
    expect(fetched).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(kept.size).toBe(1));
    // The Cache API refuses a 206: the piece is kept as a whole response of its own, never as the file.
    expect([...kept.keys()][0]).not.toBe(track);
    expect([...kept.values()][0]!.status).toBe(200);

    const again = await ask('bytes=0-9');
    expect(fetched).toHaveBeenCalledOnce();
    expect(again.status).toBe(206);
    expect(again.headers.get('content-range')).toBe('bytes 0-9/100');
    expect([...new Uint8Array(await again.arrayBuffer())]).toEqual([...file.slice(0, 10)]);
  });

  it('gives the whole file for a range form it does not read', async () => {
    const whole = await serving(true).ask('bytes=0-9, 20-29');
    expect(whole.status).toBe(200);
    expect((await whole.arrayBuffer()).byteLength).toBe(100);
  });
});
