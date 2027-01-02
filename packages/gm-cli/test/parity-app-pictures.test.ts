import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { answerFixture } from '../src/look/parity-app-answer.js';
import { BoardPicture } from '../src/look/parity-app-logo.js';
import { serveApp } from '../src/look/parity-app-serve.js';

type Route = Parameters<typeof answerFixture>[0];
const root = resolve(import.meta.dirname, '../../..');

it("serves the boards' own pictures, also for the town and the paper that only the host has", async () => {
  const dist = mkdtempSync(join(tmpdir(), 'ogm-parity-pictures-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html>');
  const app = await serveApp(root, dist, '/');
  try {
    const type = async (path: string) => {
      const response = await fetch(new URL(path, app.url));
      return `${response.status} ${response.headers.get('content-type')}`;
    };
    expect(await type('/town/models/bake/poster-portrait.webp')).toMatch(/^200/);
    expect(await type('/docs/design/ux-canvas/project/previews/goblin-cellar-logo.webp')).toMatch(/^200 image\//);
    expect(await type('/proto/demo/assets/img/paper-bg.png')).toMatch(/^200/);
    expect(await type('/docs/design/ux-canvas/project/assets/ev2/floor.png')).toMatch(/^200 image\//);
    expect(await type('/docs/design/ux-canvas/project/Main.dc.html')).toMatch(/^404/);
    expect(await type('/town/index.html')).toMatch(/^404/);
  } finally {
    await app.close();
    rmSync(dist, { recursive: true, force: true });
  }
});

it('answers a picture by its id, one of a build, a saved draft and the town, and nothing it was not given', async () => {
  const errors = new Set<string>();
  const ask = async (method: string, path: string, fixture: string, mocks: Record<string, unknown> = {}) => {
    const answers: unknown[] = [];
    const route = {
      request: () => ({
        method: () => method,
        frame: () => ({
          page: () => ({ url: () => 'http://127.0.0.1/g/cellar', viewportSize: () => ({ width: 390, height: 844 }) }),
        }),
        headers: () => ({ 'x-ogm-expected-user-id': 'u1' }),
        postDataJSON: () => ({}),
      }),
      fetch: async ({ url }: { url: string }) => url,
      fulfill: async (answer: unknown) => void answers.push(answer),
    } as unknown as Route;
    const url = new URL(path, 'http://127.0.0.1');
    await answerFixture(route, url, true, fixture, mocks, errors);
    return answers[0];
  };
  const id = '61ce756c37a2d33cfa09b46f8efab54c';
  expect(await ask('GET', `/blobs/sha256/${id}${id}`, 'activity')).toEqual({
    response: `http://127.0.0.1/_blob/${id}`,
  });
  expect(await ask('GET', `/api/catalog/blobs/${id}${id}`, 'allowed-assets')).toEqual({
    response: `http://127.0.0.1/_blob/${id}`,
  });
  expect(await ask('GET', '/api/v1/source', 'source', { '/api/v1/source': {} })).toMatchObject({
    headers: { 'x-ogm-user-id': 'u1' },
  });
  expect(await ask('PUT', '/api/v1/draft', 'review', { 'POST /api/v1/draft': { saved: true } })).toEqual({
    status: 200,
    json: { saved: true },
    headers: { 'x-ogm-user-id': 'u1' },
  });
  const tile = '/api/v1/artifacts/media/d/g/b/media/map.jpg';
  expect(await ask('GET', tile, 'editor-scenes', { [tile]: new BoardPicture('/docs/map.jpg') })).toEqual({
    response: 'http://127.0.0.1/docs/map.jpg',
  });
  const mail = { '/api/v1/admin/mail': 'all', '/api/v1/admin/mail?unopened=1': 'unopened' };
  expect(await ask('GET', '/api/v1/admin/mail?unopened=1', 'admin-mail', mail)).toMatchObject({ json: 'unopened' });
  expect(await ask('GET', '/api/v1/admin/mail?page=2', 'admin-mail', mail)).toMatchObject({ json: 'all' });
  expect(await ask('GET', '/town/index.html', 'title')).toMatchObject({ status: 200, contentType: 'text/html' });
  /* Before anything of its own runs, a sample game has the screen's size. */
  expect(await ask('GET', '/frame-bootstrap/cellar/b', 'editor-settings')).toMatchObject({
    body: expect.stringMatching(
      /^<!doctype html><script>Object\.defineProperties\(screen, \{ width: \{ value: 390 \}, height: \{ value: 844 \}/u,
    ),
  });
  const file = { '/api/catalog/media/file': new Uint8Array([1, 2]) };
  expect(await ask('GET', '/api/catalog/media/file', 'asset-model', file)).toEqual({
    status: 200,
    body: Buffer.from([1, 2]),
  });
  expect(await ask('GET', '/frame-bootstrap/docs/scene.jpg', 'editor-arena')).toEqual({
    response: 'http://127.0.0.1/docs/scene.jpg',
  });
  expect(await ask('GET', '/api/v1/games/cellar/branches/main/reapply/b_1', 'editor-arena')).toMatchObject({
    json: { needsChoice: [], conflicts: [] },
  });
  expect(errors.size).toBe(0);
  expect(await ask('DELETE', '/api/v1/draft', 'review', { 'POST /api/v1/draft': {} })).toMatchObject({ status: 404 });
  expect([...errors]).toEqual(['unmocked app request: /api/v1/draft']);
});
