// @vitest-environment node
import { statSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createPreviewServer } from '../tools/preview-server.mjs';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, statSync: vi.fn(fs.statSync) };
});

const listen = (server: Server) =>
  new Promise<string>((done) =>
    server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );

describe('internal app preview server', () => {
  const seen: { method?: string; url?: string; headers: IncomingHttpHeaders; body: string }[] = [];
  let api: Server;
  let preview: Server;
  let base = '';
  let scratch: string;
  let dir: string;

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'ogm-preview-'));
    dir = join(scratch, 'build.aaaaaaaaaaaa.first');
    await mkdir(dir);
    await symlink(dir, join(scratch, 'current'));
    await mkdir(join(dir, 'assets'));
    await mkdir(join(dir, 'town'));
    await mkdir(join(dir, 'g'));
    await writeFile(join(dir, 'index.html'), '<!doctype html><title>app</title>');
    await writeFile(join(dir, 'assets', 'app-1.js'), 'export {};');
    await writeFile(join(dir, 'assets', 'old-Abc123xy.js'), 'console.log("retained");');
    await writeFile(join(dir, 'assets', 'old.txt'), 'unversioned');
    await writeFile(join(dir, 'town', 'models.bin.gz'), 'raw');
    await writeFile(join(dir, 'g', 'abc'), 'a static file the forced web-shell rule must shadow');
    await writeFile(join(dir, '_headers'), '/*\n  X-Robots-Tag: noindex\n/assets/*\n  Cache-Control: immutable\n');
    await writeFile(join(dir, 'ogm-build.json'), JSON.stringify({ sha: 'a'.repeat(40) }));
    api = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        if (req.url === '/api/v1/web-shell/g/forbidden') return void res.writeHead(403).end('Forbidden');
        if (req.headers.accept === 'application/vnd.ogm.web-shell-authorization') {
          const isolation =
            req.url === '/api/v1/web-shell/g/abc?wasmThreads=1'
              ? { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }
              : {};
          return void res.writeHead(204, isolation).end();
        }
        res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'session=1; Secure; HttpOnly' });
        res.end(`api ${req.url}`);
      });
    });
    const apiBase = await listen(api);
    preview = createPreviewServer({
      dir: join(scratch, 'current'),
      api: apiBase,
    });
    base = await listen(preview);
  });

  afterAll(async () => {
    api.close();
    preview.close();
    await rm(scratch, { recursive: true, force: true });
  });

  it('serves the SPA and static files with their _headers', async () => {
    const home = await fetch(`${base}/`);
    expect(await home.text()).toContain('<title>app</title>');
    expect(home.headers.get('x-robots-tag')).toBe('noindex');
    const asset = await fetch(`${base}/assets/app-1.js`);
    expect(asset.headers.get('content-type')).toMatch(/javascript/u);
    expect(asset.headers.get('cache-control')).toBe('immutable');
    expect((await fetch(`${base}/assets/gone-2.js`)).status).toBe(404);
    expect(await (await fetch(`${base}/town/models.bin.gz`)).text()).toBe('raw');
    expect((await fetch(`${base}/assets/%E0%A4%A`)).status).toBe(404);
    expect((await fetch(`${base}/`)).status).toBe(200);
  });

  it('treats a failed static file lookup as a miss', async () => {
    vi.mocked(statSync).mockImplementationOnce(() => {
      throw new Error('fixture file lookup failed');
    });

    expect((await fetch(`${base}/assets/app-1.js`)).status).toBe(404);
    expect((await fetch(`${base}/assets/app-1.js`)).status).toBe(200);
  });

  it('proxies the API, auth, blobs and web shell with method, body, query, origin and cookies intact', async () => {
    const signIn = await fetch(`${base}/auth/sign-in/magic-link?x=1`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://preview.example.test:8444',
        'x-nf-client-connection-ip': '203.0.113.9',
      },
      body: '{"email":"kim@example.com"}',
    });
    expect(signIn.headers.get('set-cookie')).toContain('session=1');
    const auth = seen.at(-1)!;
    expect(auth).toMatchObject({
      method: 'POST',
      url: '/auth/sign-in/magic-link?x=1',
      body: '{"email":"kim@example.com"}',
    });
    expect(auth.headers.origin).toBe('https://preview.example.test:8444');
    expect(auth.headers['x-nf-client-connection-ip']).toBeUndefined();

    expect(await (await fetch(`${base}/api/v1/me`)).text()).toBe('api /api/v1/me');
    expect(await (await fetch(`${base}/blobs/sha256/example`)).text()).toBe('api /blobs/sha256/example');
    // The web shell decides access; an allowed page is this build's index.html, not the API's (prod's) copy.
    vi.mocked(statSync).mockClear();
    expect(await (await fetch(`${base}/g/abc`)).text()).toContain('<title>app</title>');
    expect(statSync).not.toHaveBeenCalledWith(join(dir, 'g', 'abc'), expect.anything());
    expect(seen.at(-1)!.url).toBe('/api/v1/web-shell/g/abc');
    expect(seen.at(-1)!.headers.accept).toBe('application/vnd.ogm.web-shell-authorization');
    expect(await (await fetch(`${base}/blobs/edit`)).text()).toContain('<title>app</title>');
    expect(seen.at(-1)!.url).toBe('/api/v1/web-shell/blobs/edit');
    await fetch(`${base}/signin`);
    expect(seen.at(-1)!.url).toBe('/api/v1/web-shell/signin/');
    const refused = await fetch(`${base}/g/forbidden`);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toBe('Forbidden');
  });

  it('preserves the game shell isolation headers on the preview document', async () => {
    const normal = await fetch(`${base}/g/abc`);
    const isolated = await fetch(`${base}/g/abc?wasmThreads=1`);
    expect(await normal.text()).toContain('<title>app</title>');
    expect(await isolated.text()).toContain('<title>app</title>');
    expect(normal.headers.has('cross-origin-embedder-policy')).toBe(false);
    expect(isolated.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(isolated.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  });

  it('serves the new build marker and headers after an atomic release switch', async () => {
    const first = await fetch(`${base}/ogm-build.json`);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(await first.json()).toEqual({ sha: 'a'.repeat(40) });

    const release = join(scratch, 'build.bbbbbbbbbbbb.second');
    await mkdir(release);
    await writeFile(join(release, 'index.html'), '<title>second</title>');
    await mkdir(join(release, '_headers'));
    await writeFile(join(release, 'ogm-build.json'), JSON.stringify({ sha: 'b'.repeat(40) }));
    await symlink(release, join(scratch, 'next'));
    await rename(join(scratch, 'next'), join(scratch, 'current'));

    const unavailable = await fetch(`${base}/ogm-build.json`);
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('cache-control')).toBe('no-store');

    await rm(join(release, '_headers'), { recursive: true });
    await writeFile(join(release, '_headers'), '/*\n  X-Robots-Tag: noindex, nofollow\n');
    await writeFile(join(release, '_redirects'), '/* /index.html 200\n');

    const marker = await fetch(`${base}/ogm-build.json`);
    expect(marker.headers.get('cache-control')).toBe('no-store');
    expect(await marker.json()).toEqual({ sha: 'b'.repeat(40) });
    const home = await fetch(`${base}/`);
    expect(home.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await home.text()).toContain('<title>second</title>');
    const asset = await fetch(`${base}/assets/old-Abc123xy.js`);
    expect(asset.status).toBe(200);
    expect(await asset.text()).toContain('retained');
    expect((await fetch(`${base}/assets/old.txt`)).status).toBe(404);
    expect(await (await fetch(`${base}/api/v1/me?x=1`)).text()).toBe('api /api/v1/me?x=1');
  });

  it('serves another kept build, as a whole, to a request that names its commit', async () => {
    const kept = join(scratch, 'build.cccccccccccc.players');
    await mkdir(kept);
    await writeFile(join(kept, 'index.html'), '<!doctype html><title>what players have</title>');
    await writeFile(join(kept, 'ogm-build.json'), JSON.stringify({ sha: 'c'.repeat(40) }));
    const ask = (path: string, commit: string) =>
      fetch(`${base}${path}`, { headers: { cookie: `session=1; ogm-preview-build=${commit}` } });
    for (const path of ['/', '/g/abc'])
      expect(await (await ask(path, 'c'.repeat(40))).text()).toContain('what players have');
    expect(await (await ask('/ogm-build.json', 'c'.repeat(40))).json()).toEqual({ sha: 'c'.repeat(40) });
    expect(await (await fetch(`${base}/`)).text()).not.toContain('what players have');
    for (const unknown of ['d'.repeat(40), '../current']) expect((await ask('/', unknown)).status).toBe(503);
  });
});
