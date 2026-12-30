import { createHmac } from 'node:crypto';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { buildRefKey } from '../../../packages/asset-cdn/src/frame.js';
import { handle, type Env } from '../src/index.js';

const SECRET = 'a-test-secret-of-at-least-32-bytes!!';
const NOW = 1_800_000_000;
const FILE = `${'a'.repeat(64)}.png`;

/** Signs like services/api/src/play-tokens/token.ts. */
function token(v = 'draft', exp = NOW + 600): string {
  const body = Buffer.from(JSON.stringify({ g: 'g_private', v, u: 'someone', exp })).toString('base64url');
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}

/** A bucket that holds one build, `held`, and not the draft. */
const objects: Record<string, string | undefined> = {
  [buildRefKey('g_private', 'held')]: JSON.stringify({
    gameId: 'g_private',
    buildId: 'held',
    files: 'list.json',
    entry: 'entry.html',
  }),
  'list.json': '{"version":1,"files":{}}',
};
const env: Env = {
  BUCKET: {
    get: async (key) => {
      const text = objects[key];
      if (!text) return null;
      return { body: new Blob([text]).stream(), size: text.length, text: async () => text };
    },
    head: async () => null,
  },
  PLAY_TOKEN_SECRET: SECRET,
  APP_ORIGINS: 'https://app.example',
};
const get = (path: string, t = '') => handle(new Request(`https://games.example/g/g_private/${path}?t=${t}`), env, NOW);

const asked: string[] = [];
let answer: () => Response;
beforeEach(() => {
  asked.length = 0;
  env.STUDIO_API_ORIGIN = 'https://studio.example';
  answer = () => new Response('studio bytes', { headers: { 'Set-Cookie': 'a=b', 'Content-Type': 'image/png' } });
  vi.stubGlobal('fetch', async (url: URL, { headers }: { headers: Record<string, string> }) => {
    asked.push(`${url.href} ${headers['x-ogm-play-token'] === token()}`);
    return answer();
  });
});
afterEach(() => vi.unstubAllGlobals());

it('gets a build that it does not hold from the studio, under its own headers (#4795)', async () => {
  const response = await get(`draft/${FILE}`, token());
  expect([response.status, await response.text()]).toEqual([200, 'studio bytes']);
  expect(asked).toEqual([`https://studio.example/api/v1/build-files/g_private/draft/${FILE} true`]);
  // This address shares the app's site.
  expect(Object.fromEntries(response.headers)).toMatchObject({
    'content-disposition': 'attachment',
    'content-security-policy': "default-src 'none'; sandbox",
    'content-type': 'image/png',
  });
  expect(response.headers.has('set-cookie')).toBe(false);
});

it('asks nobody without a token for that build, or for a build that it holds', async () => {
  for (const refused of ['', token('held'), token('draft', NOW)])
    expect((await get(`draft/${FILE}`, refused)).status).toBe(403);
  // A build that players have never waits for the studio.
  expect((await get('held/files.json', token('held'))).status).toBe(200);
  expect(asked).toEqual([]);
});

it('says only that there is no such file when the studio gives none', async () => {
  const refusal = async () => {
    const response = await get(`draft/${FILE}`, token());
    return [response.status, await response.text()];
  };
  for (const status of [302, 401, 500, 503]) {
    answer = () => new Response('studio trouble', { status });
    expect(await refusal()).toEqual([404, 'Not Found']);
  }
  answer = () => {
    throw new TypeError('no connection');
  };
  expect(await refusal()).toEqual([404, 'Not Found']);
  asked.length = 0;
  env.STUDIO_API_ORIGIN = '';
  expect(await refusal()).toEqual([404, 'Not Found']);
  expect(asked).toEqual([]);
});
