import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { launch } from '../src/browser.js';
import { keepOnlyHttpCache, openQaContext, type QaContext } from '../src/qa-context.js';

const IMMUTABLE = 'public, max-age=31536000, immutable';
let app: Server;
let games: Server;
let origin: string;
let browser: Browser;
let root: string;
/** What `/assets/app-AAAAAAAA.js` holds; undefined: this deploy lost the file. */
let build: string | undefined;
const sent: { method: string; path: string; status: number }[] = [];

const listen = (server: Server, host: string) =>
  new Promise<string>((done) =>
    server.listen(0, '127.0.0.1', () => done(`http://${host}:${(server.address() as AddressInfo).port}`)),
  );

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'qa-context-'));
  let gamesOrigin = '';
  app = createServer((req, res) => {
    const reply = (status: number, headers: Record<string, string>, body = '') => {
      sent.push({ method: req.method!, path: req.url!, status });
      res.writeHead(status, { 'access-control-allow-origin': '*', ...headers }).end(body);
    };
    if (req.url === '/assets/app-AAAAAAAA.js') {
      if (build === undefined) return reply(404, {});
      const headers = { 'content-type': 'text/javascript', 'cache-control': IMMUTABLE, etag: `W/"${build}"` };
      if (req.headers['if-none-match'] === headers.etag) return reply(304, headers);
      return reply(200, headers, `window.build = '${build}'; /*${'x'.repeat(300_000)}*/`);
    }
    if (req.url === '/api/list') return reply(200, { 'cache-control': 'private, max-age=3600' }, `list of ${build}`);
    if (req.url === '/sw.js')
      return reply(200, { 'content-type': 'text/javascript' }, "addEventListener('fetch', () => {});");
    if (req.url === '/')
      return reply(
        200,
        { 'content-type': 'text/html', 'cache-control': 'no-store' },
        `<script src="/assets/app-AAAAAAAA.js"></script><iframe src="${gamesOrigin}/"></iframe>`,
      );
    return reply(200, {}, 'ok');
  });
  origin = await listen(app, '127.0.0.1');
  // `localhost` is another site, so this frame runs in its own process, as the games origin does.
  games = createServer((_req, res) =>
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end(`<script>fetch('${origin}/saves/frame', { method: 'POST' }).catch(() => {})</script>`),
  );
  gamesOrigin = await listen(games, 'localhost');
  browser = await launch(true);
});

afterAll(async () => {
  await browser?.close();
  app?.close();
  games?.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  build = 'one';
  sent.length = 0;
});

async function visit<T>(account: string, run: (page: Page, opened: QaContext) => Promise<T>) {
  const opened = await openQaContext(browser, { viewport: { width: 390, height: 844 } }, { root, account });
  try {
    const page = await opened.context.newPage();
    const result = await run(page, opened);
    return { cache: opened.cache, result };
  } finally {
    await opened.context.close();
  }
}

const statuses = (path: string) => sent.filter((entry) => entry.path === path).map((entry) => entry.status);

/** Everything a page can use to recognise a returning player. */
const traces = (page: Page) =>
  page.evaluate(async () => ({
    cookie: document.cookie,
    local: localStorage.length,
    session: sessionStorage.length,
    databases: (await indexedDB.databases()).map(({ name }) => name),
    caches: await caches.keys(),
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
const NEW_PLAYER = { cookie: '', local: 0, session: 0, databases: [], caches: [], workers: 0 };

it('keeps the HTTP cache between runs and still opens as a brand-new player', async () => {
  const first = await visit('player', async (page) => {
    await page.goto(origin);
    expect(await traces(page)).toEqual(NEW_PLAYER);
    await page.evaluate(async () => {
      document.cookie = 'seen=1; max-age=86400';
      localStorage.setItem('seen', '1');
      sessionStorage.setItem('seen', '1');
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('seen', 1);
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(new Error('no IndexedDB'));
      });
      await (await caches.open('seen')).put('/kept', new Response('kept'));
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
    });
    // The page did leave every trace, so an empty second visit proves the wipe.
    return traces(page);
  });
  expect(first.cache).toBe('cold');
  expect(first.result).toEqual({
    cookie: 'seen=1',
    local: 1,
    session: 1,
    databases: ['seen'],
    caches: ['seen'],
    workers: 1,
  });
  expect(statuses('/assets/app-AAAAAAAA.js')).toEqual([200]);

  const profile = join(root, 'chromium-player', 'profile');
  expect(readdirSync(profile)).toEqual(['Default']);
  expect(readdirSync(join(profile, 'Default'))).toEqual(['Cache']);

  sent.length = 0;
  const second = await visit('player', async (page) => {
    await page.goto(origin);
    expect(await page.evaluate(() => (window as unknown as { build: string }).build)).toBe('one');
    return traces(page);
  });
  expect(second).toEqual({ cache: 'warm', result: NEW_PLAYER });
  // The server confirmed the kept copy; its 300 kB body did not cross the network again.
  expect(statuses('/assets/app-AAAAAAAA.js')).toEqual([304]);
});

it('shows a new deploy, a changed API answer and a lost file on the next run', async () => {
  const look = (page: Page) =>
    page.evaluate(async () => ({
      build: (window as unknown as { build?: string }).build,
      list: await (await fetch('/api/list')).text(),
    }));
  const open = () =>
    visit('deploys', async (page) => {
      await page.goto(origin);
      return look(page);
    });
  expect((await open()).result).toEqual({ build: 'one', list: 'list of one' });
  build = 'two';
  // Both answers said they could be reused without asking.
  expect(await open()).toEqual({ cache: 'warm', result: { build: 'two', list: 'list of two' } });
  build = undefined;
  expect((await open()).result.build).toBeUndefined();
});

it('blocks writes in every frame and leaves reads and the cache on', async () => {
  const run = () =>
    visit('guard', async (page, opened) => {
      await opened.blockWrites((url) => url.pathname.startsWith('/saves/'));
      await page.goto(origin, { waitUntil: 'networkidle' });
      return page.evaluate(async () => ({
        write: await fetch('/saves/page', { method: 'PUT', body: '{}' }).then(
          () => 'sent',
          () => 'blocked',
        ),
        read: (await fetch('/saves/page')).status,
        other: (await fetch('/play', { method: 'POST', body: '{}' })).status,
      }));
    });
  await run();
  sent.length = 0;
  expect(await run()).toEqual({ cache: 'warm', result: { write: 'blocked', read: 200, other: 200 } });
  expect(sent.filter(({ path }) => path.startsWith('/saves/'))).toEqual([
    { method: 'GET', path: '/saves/page', status: 200 },
  ]);
  expect(statuses('/assets/app-AAAAAAAA.js')).toEqual([304]);
});

it('keeps accounts apart, and runs without a cache when another run holds the profile', async () => {
  await visit('busy', async (page) => {
    await page.goto(origin);
    expect((await visit('other', () => Promise.resolve())).cache).toBe('cold');
    const second = await visit('busy', async (other) => {
      await other.goto(origin);
      return traces(other);
    });
    expect(second).toEqual({ cache: 'unavailable', result: NEW_PLAYER });
  });
});

it('starts empty without a cache request', async () => {
  const { context, cache } = await openQaContext(browser, {});
  await context.close();
  expect(cache).toBe('off');
});

it('removes everything but the HTTP cache, storage it has never heard of included', () => {
  const profile = join(root, 'unit');
  for (const dir of ['Default/Cache/Cache_Data', 'Default/Future Storage', 'Future Profile Data'])
    mkdirSync(join(profile, dir), { recursive: true });
  writeFileSync(join(profile, 'Default', 'Cookies'), 'x');
  writeFileSync(join(profile, 'Local State'), 'x');
  expect(keepOnlyHttpCache(profile)).toBe('warm');
  expect(readdirSync(profile)).toEqual(['Default']);
  expect(readdirSync(join(profile, 'Default'))).toEqual(['Cache']);
  rmSync(join(profile, 'Default', 'Cache'), { recursive: true });
  expect(keepOnlyHttpCache(profile)).toBe('cold');
  expect(existsSync(profile)).toBe(true);
});
