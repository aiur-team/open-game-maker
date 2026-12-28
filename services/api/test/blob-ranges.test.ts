import { beforeEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { blobRoutes } from '../src/blobs/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

/* Safari plays a video only from a server that sends the parts it asks for (#3724). */
let mayRead: boolean;
let get: (range?: string, headers?: Record<string, string>, method?: string) => Promise<Response>;
const viewer = { ...asUser('viewer'), cookie: 'session=test' };

beforeEach(async () => {
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'viewer',
      displayName: 'Viewer',
      email: 'viewer@example.test',
      capability: 'creator',
      platformRole: 'none',
    },
  ]);
  const clip = await deps.blobStore.put(new TextEncoder().encode('0123456789'), 'video/mp4');
  mayRead = true;
  const app = createApp(deps).route(
    '/blobs',
    blobRoutes(async (hash) => mayRead && hash === clip.hash),
  );
  get = async (range, headers = viewer, method = 'GET') =>
    app.request(`/blobs/sha256/${clip.hash.slice(7)}`, { method, headers: { ...headers, ...(range && { range }) } });
});

it.each([
  ['the first two bytes, which Safari asks for before it plays', 'bytes=0-1', 'bytes 0-1/10', '01'],
  ['a part from the middle', 'bytes=4-6', 'bytes 4-6/10', '456'],
  ['everything from a point on', 'bytes=7-', 'bytes 7-9/10', '789'],
  ['the last bytes', 'bytes=-2', 'bytes 8-9/10', '89'],
  ['what is left when the part runs past the end', 'bytes=8-99', 'bytes 8-9/10', '89'],
  ['the whole clip as one part', 'bytes=0-', 'bytes 0-9/10', '0123456789'],
])('sends %s, and only to someone who may read the clip', async (_name, range, contentRange, body) => {
  const part = await get(range);
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe(contentRange);
  expect(part.headers.get('content-length')).toBe(String(body.length));
  expect(part.headers.get('content-type')).toBe('video/mp4');
  expect(part.headers.get('accept-ranges')).toBe('bytes');
  expect(part.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect(await part.text()).toBe(body);

  const signedOut = await get(range, {});
  mayRead = false;
  const noLonger = await get(range);
  expect([signedOut.status, noLonger.status]).toEqual([401, 404]);
  for (const refused of [signedOut, noLonger]) {
    expect(refused.headers.get('content-range')).toBeNull();
    expect(refused.headers.get('cache-control')).toBe('private, no-store');
    expect(await refused.text()).not.toContain(body);
  }
});

it.each(['bytes=10-', 'bytes=6-4', 'bytes=-0', 'bytes=0-1,4-5', 'lines=0-1', 'bytes=-'])(
  'refuses the impossible part %s and names the size only to someone who may read the clip',
  async (range) => {
    const refused = await get(range);
    expect(refused.status).toBe(416);
    expect(refused.headers.get('content-range')).toBe('bytes */10');
    expect(refused.headers.get('cache-control')).toBe('private, no-store');
    expect(await refused.text()).toBe('');
    mayRead = false;
    const hidden = await get(range);
    expect(hidden.status).toBe(404);
    expect(hidden.headers.get('content-range')).toBeNull();
  },
);

it('sends the whole clip when no part is asked for, and says that parts work', async () => {
  const whole = await get();
  expect(whole.status).toBe(200);
  expect(whole.headers.get('accept-ranges')).toBe('bytes');
  expect(whole.headers.get('content-length')).toBe('10');
  expect(whole.headers.get('content-range')).toBeNull();
  expect(await whole.text()).toBe('0123456789');
  const head = await get('bytes=0-1', viewer, 'HEAD');
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe('10');
});
