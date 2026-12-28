import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertPublishAppAbilities, liveAppOrigin, readManifestAppAbilities } from '../src/publish-app-abilities.js';
import { tempDir } from './helpers.js';

let server: Server;
let liveOrigin: string;
let markerStatus = 200;
let markerBody = JSON.stringify({ sha: 'a'.repeat(40), abilities: ['textEntry.touch'] });
let markerRequests: { url: string; cacheControl?: string; authorization?: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    markerRequests.push({
      url: req.url ?? '',
      cacheControl: req.headers['cache-control'],
      authorization: req.headers.authorization,
    });
    res.writeHead(markerStatus, { 'content-type': 'application/json' });
    res.end(markerBody);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  liveOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  markerStatus = 200;
  markerBody = JSON.stringify({ sha: 'a'.repeat(40), abilities: ['textEntry.touch'] });
  markerRequests = [];
});

function writeManifest(contents: Record<string, unknown>): string {
  const dir = tempDir('gm-abilities-');
  const file = join(dir, 'manifest.json');
  writeFileSync(file, JSON.stringify(contents));
  return file;
}

describe('publish app ability inputs', () => {
  it('prefers web.env OGM_PUBLIC_APP_ORIGIN over fallback OGM_APP_ORIGIN', () => {
    const home = tempDir('gm-abilities-home-');
    const envDir = join(home, 'env');
    mkdirSync(envDir, { recursive: true });
    writeFileSync(join(envDir, 'web.env'), 'OGM_PUBLIC_APP_ORIGIN="https://app.example.test/"\n');

    expect(liveAppOrigin({ OGM_ENV_DIR: envDir }, home, 'https://preview.example.test')).toBe(
      'https://app.example.test',
    );
    expect(liveAppOrigin({ OGM_ENV_DIR: join(home, 'missing') }, home, 'https://preview.example.test/')).toBe(
      'https://preview.example.test',
    );
  });

  it('refuses unknown manifest app abilities', () => {
    const manifest = writeManifest({ id: 'sample', appAbilities: ['textEntry.nonexistent'] });
    expect(() => readManifestAppAbilities(manifest)).toThrow(
      'Cannot publish because manifest.json asks for unknown app ability "textEntry.nonexistent".',
    );
  });
});

describe('publish live app abilities gate', () => {
  it('passes when the live app advertises every needed ability without credentials', async () => {
    const manifest = writeManifest({ id: 'sample', appAbilities: ['textEntry.touch'] });
    const checks: { name: string; result: 'passed' | 'failed' }[] = [];
    const failed: string[] = [];

    await assertPublishAppAbilities(manifest, {
      env: { OGM_PUBLIC_APP_ORIGIN: liveOrigin },
      home: tempDir('gm-abilities-home-'),
      fallbackOrigin: undefined,
      checks,
      failCheck: async (name) => {
        failed.push(name);
      },
    });

    expect(checks).toEqual([{ name: 'live app abilities', result: 'passed' }]);
    expect(failed).toEqual([]);
    expect(markerRequests).toEqual([{ url: '/ogm-build.json', cacheControl: 'no-cache', authorization: undefined }]);
  });

  it('refuses with one plain sentence naming the missing ability when the live app lacks it', async () => {
    markerBody = JSON.stringify({ sha: 'a'.repeat(40), abilities: ['host.pause'] });
    const manifest = writeManifest({ id: 'sample', appAbilities: ['textEntry.touch'] });
    const checks: { name: string; result: 'passed' | 'failed' }[] = [];
    const failed: string[] = [];

    await expect(
      assertPublishAppAbilities(manifest, {
        env: { OGM_PUBLIC_APP_ORIGIN: liveOrigin },
        home: tempDir('gm-abilities-home-'),
        fallbackOrigin: undefined,
        checks,
        failCheck: async (name) => {
          failed.push(name);
        },
      }),
    ).rejects.toThrow('Cannot publish because the live app does not support textEntry.touch.');

    expect(checks).toEqual([]);
    expect(failed).toEqual(['live app abilities']);
  });

  it.each([
    ['omits abilities', 200, JSON.stringify({ sha: 'a'.repeat(40) })],
    ['returns 404', 404, 'Not found'],
    ['returns HTML', 200, '<!doctype html><html></html>'],
  ])('treats an older live app that %s as having no abilities', async (_label, status, body) => {
    markerStatus = status;
    markerBody = body;
    const manifest = writeManifest({ id: 'sample', appAbilities: ['textEntry.touch'] });
    const failed: string[] = [];

    await expect(
      assertPublishAppAbilities(manifest, {
        env: { OGM_PUBLIC_APP_ORIGIN: liveOrigin },
        home: tempDir('gm-abilities-home-'),
        fallbackOrigin: undefined,
        checks: [],
        failCheck: async (name) => {
          failed.push(name);
        },
      }),
    ).rejects.toThrow('Cannot publish because the live app does not support textEntry.touch.');
    expect(failed).toEqual(['live app abilities']);
  });

  it('publishes as before when the manifest needs no app abilities', async () => {
    markerBody = JSON.stringify({ sha: 'a'.repeat(40) });
    const manifest = writeManifest({ id: 'sample' });
    const checks: { name: string; result: 'passed' | 'failed' }[] = [];

    await assertPublishAppAbilities(manifest, {
      env: {},
      home: tempDir('gm-abilities-home-'),
      fallbackOrigin: undefined,
      checks,
      failCheck: async () => {
        throw new Error('should not fail');
      },
    });

    expect(checks).toEqual([]);
    expect(markerRequests).toEqual([]);
  });
});
