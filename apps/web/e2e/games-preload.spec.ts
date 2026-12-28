import { createHash } from 'node:crypto';
import { createServer, request as ask, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

// The browser's own cache is what this is about, and Playwright turns it off for a page with routes. So one server
// answers the API and the pictures, and hands on everything else.
test.use({ serviceWorkers: 'block' });

const picture = readFileSync(new URL('../public/proto/art/goblin-fight.webp', import.meta.url));
const user = { id: 'u1', name: 'Kim', email: 'kim@example.com' };
const address = (name: string, type: string) =>
  `/card/${createHash('sha256').update(name).digest('hex')}.${type}?t=pass`;
const image = (name: string) => {
  const sizes = (type: string) => [320, 640, 1280].map((width) => ({ width, path: address(`${name} ${width}`, type) }));
  return { width: 1280, height: 720, sources: { avif: sizes('webp'), webp: sizes('webp'), png: sizes('webp') } };
};
const games = ['one', 'two', 'three'].map((id, index) => ({
  id,
  ownerId: 'u2',
  title: `Game ${id}`,
  createdAt: `2026-11-0${9 - index}T00:00:00Z`,
  releaseState: 'released',
  publishedReleaseId: 'release',
  canPlay: true,
  coverUrl: address(`${id} cover`, 'webp'),
  logoUrl: address(`${id} logo`, 'webp'),
  coverImage: image(`${id} cover`),
  logoImage: image(`${id} logo`),
  trailerUrl: address(`${id} trailer`, 'mp4'),
}));

let server: Server;
let origin: string;
let signedIn = true;
let asked: string[] = [];
const cards = () => asked.filter((path) => path.startsWith('/card/'));

test.beforeEach(async ({ baseURL }) => {
  asked = [];
  signedIn = true;
  server = createServer((request, response) => {
    const path = request.url!;
    asked.push(path);
    const json = (body: unknown, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json', 'x-ogm-user-id': user.id });
      response.end(JSON.stringify(body));
    };
    if (path.startsWith('/card/')) {
      const video = path.includes('.mp4');
      const headers = {
        'content-type': video ? 'video/mp4' : 'image/webp',
        'cache-control': 'private, max-age=31536000, immutable',
        etag: `"${path.slice(6, 70)}"`,
      };
      return void setTimeout(() => {
        if (!video) return response.writeHead(200, headers).end(picture);
        response.writeHead(206, { ...headers, 'content-range': 'bytes 0-1048575/2097152' }).end(Buffer.alloc(1048576));
      }, 100);
    }
    if (path === '/auth/get-session')
      return json(
        signedIn ? { user, session: { id: 's1', userId: user.id, expiresAt: '2099-01-01T00:00:00Z' } } : null,
      );
    if (path === '/auth/providers') return json({ providers: ['magic-link'] });
    if (path === '/api/v1/me') return json({ user, capability: 'player', platformRole: 'none' });
    if (path === '/api/v1/games')
      return json({ games: games.map((game) => ({ ...game, trailerUrl: origin + game.trailerUrl })) });
    if (/^\/(?:api|auth)\//u.test(path)) return json({ error: 'not_found' }, 404);
    const { hostname, port } = new URL(baseURL!);
    const onward = ask({ hostname, port, path, method: request.method, headers: request.headers }, (answer) => {
      response.writeHead(answer.statusCode!, answer.headers);
      answer.pipe(response);
    });
    onward.on('error', () => response.destroy());
    request.pipe(onward);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterEach(() => {
  server.closeAllConnections();
  return new Promise<void>((resolve) => server.close(() => resolve()));
});

test('the list shows every picture from the cache after the title, and again on the next visit (#4105)', async ({
  page,
}) => {
  await page.goto(origin);
  // Three games with a thumbnail and a logo, then their trailers, in the list's order.
  await expect.poll(() => cards().filter((path) => path.includes('.mp4')).length).toBe(3);
  const loaded = cards();
  const names = games.map(({ trailerUrl }) => trailerUrl);
  expect(loaded.slice(-3)).toEqual(names);
  expect(new Set(loaded).size).toBe(loaded.length);

  const painted = async () => {
    const pictures = page.locator('.games-grid img.game-cover-image, .games-grid img.game-logo');
    await expect(pictures).toHaveCount(6);
    await expect
      .poll(() => pictures.evaluateAll((all) => all.every((item) => (item as HTMLImageElement).naturalWidth > 0)))
      .toBe(true);
  };
  await page.getByRole('button', { name: 'Play' }).click();
  await painted();
  await page.reload();
  await painted();
  expect(cards()).toEqual(loaded);
});

test('nothing of the list is asked for behind the title when nobody is signed in', async ({ page }) => {
  signedIn = false;
  await page.goto(origin);
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect.poll(() => asked).toContain('/auth/get-session');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForURL('**/signin**');
  expect(asked.filter((path) => path === '/api/v1/games' || path.startsWith('/card/'))).toEqual([]);
});
