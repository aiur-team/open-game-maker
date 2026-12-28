import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { markComplete } from '../src/layout.js';
import { createApp } from '../src/server.js';

// The app reads a game's loading track in parts as it plays (#4416), so audio is served in parts like a trailer.
describe('games-host audio in parts', () => {
  const blobSha = 'b'.repeat(64);
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ogm-games-audio-'));
    const build = join(root, 'demo', 'b1');
    await mkdir(join(build, 'media'), { recursive: true });
    await writeFile(join(build, 'index.html'), '<h1>demo</h1>');
    await writeFile(join(build, 'media', 'loading-music.mp3'), 'loading track');
    await writeFile(join(build, 'media', 'trailer.webm'), 'webm trailer');
    await mkdir(join(root, '_a'));
    await writeFile(join(root, '_a', `${blobSha}.mp3`), 'shared track');
    await markComplete(build);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const app = () =>
    createApp({
      root,
      appOrigin: 'https://makeopen.games',
      version: '0123456789abcdef0123456789abcdef01234567',
      uptimeSec: () => 1,
      workerScript: join(root, 'missing.js'),
      authorize: async () => true,
    });

  it.each([
    ['a build', '/g/demo/b1/media/loading-music.mp3', 'loading track'],
    ['a shared blob', `/a/${blobSha}.mp3`, 'shared track'],
    ['a WebM video', '/g/demo/b1/media/trailer.webm', 'webm trailer'],
  ])('serves %s in parts, and whole after a part', async (_what, path, whole) => {
    const host = app();
    const part = await host.request(path, { headers: { Range: 'bytes=0-6' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-6/${whole.length}`);
    expect(part.headers.get('accept-ranges')).toBe('bytes');
    // The app reads it from another origin, and needs the whole length from the first part.
    if (path.endsWith('.mp3')) expect(part.headers.get('access-control-expose-headers')).toContain('Content-Range');
    expect(await part.text()).toBe(whole.slice(0, 7));
    const rest = await host.request(path, { headers: { Range: 'bytes=7-' } });
    expect(await rest.text()).toBe(whole.slice(7));
    const full = await host.request(path);
    expect([full.status, await full.text()]).toEqual([200, whole]);
    const outside = await host.request(path, { headers: { Range: `bytes=${whole.length}-` } });
    expect([outside.status, outside.headers.get('content-range')]).toEqual([416, `bytes */${whole.length}`]);
  });
});
