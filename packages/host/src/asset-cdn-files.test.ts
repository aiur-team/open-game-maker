import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { cdnFrameFiles } from './asset-cdn-files.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const ROOT = 'https://games.example.test/g/game/b1/';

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
  const state = { list, token: 'token-1', refuse: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      expect(init?.credentials).toBe('omit');
      const name = url.href.slice(ROOT.length).split('?')[0]!;
      asked.push(name);
      if (url.searchParams.get('t') !== state.token || state.refuse-- > 0) return new Response(null, { status: 403 });
      if (name === 'files.json')
        return url.searchParams.get('have') === sha(state.list)
          ? new Response(null, { status: 204 })
          : new Response(state.list);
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
afterEach(() => vi.unstubAllGlobals());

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
  expect(progress).toHaveBeenCalledWith(true);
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

it('asks for a new play token after a refused read, and reports a file it cannot get', async () => {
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
  expect((await files('gone.png')).status).toBe(503);
  expect(asked).toHaveLength(2);
  // The next request for it is not stuck behind the failed one.
  expect(await (await files('gone.png')).text()).toBe('gone');
});

it('refuses bytes that are not the listed hash', async () => {
  const { state } = worker({ 'index.html': 'page' });
  state.list = state.list.replace(sha('page'), sha('other'));
  const files = await open();
  expect((await files('index.html')).status).toBe(503);
});

it('says so when the Worker does not hold the build, or there is no token for it', async () => {
  const { state } = worker({});
  expect(await cdnFrameFiles(ROOT, 'files/game/b1', async () => undefined)).toBeNull();
  state.refuse = 2;
  expect(await cdnFrameFiles(ROOT, 'files/game/b1', token)).toBeNull();
});
