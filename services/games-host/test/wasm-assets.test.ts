import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { expect, it } from 'vitest';

import { markComplete } from '../src/layout.js';
import { createApp } from '../src/server.js';

it('serves staged Wasm and data Brotli sidecars under their original URLs and MIME types', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-wasm-assets-'));
  try {
    const build = join(root, 'demo', 'b1');
    await mkdir(build, { recursive: true });
    const assets = {
      'engine.wasm': { mime: 'application/wasm', bytes: Buffer.from('0061736d01000000', 'hex') },
      'engine.data': { mime: 'application/octet-stream', bytes: Buffer.from('example preload') },
    };
    for (const [name, { bytes }] of Object.entries(assets)) {
      await writeFile(join(build, name), bytes);
      await writeFile(join(build, `${name}.br`), brotliCompressSync(bytes));
    }
    await writeFile(join(build, 'uncompressed.wasm'), assets['engine.wasm'].bytes);
    await symlink(join(build, 'engine.wasm.br'), join(build, 'uncompressed.wasm.br'));
    await markComplete(build);

    const host = createApp({ root, appOrigin: 'https://app.example.test', version: 'test', workerScript: 'unused.js' });
    for (const [name, { bytes, mime }] of Object.entries(assets)) {
      const requestPath = `/g/demo/b1/${name}`;
      const compressed = await host.request(requestPath, { headers: { 'Accept-Encoding': 'br' } });
      expect(compressed.headers.get('Content-Encoding')).toBe('br');
      expect(compressed.headers.get('Content-Type')).toBe(mime);
      expect(compressed.headers.get('Vary')).toContain('Accept-Encoding');
      expect(brotliDecompressSync(Buffer.from(await compressed.arrayBuffer()))).toEqual(bytes);
      const prefersGzip = await host.request(requestPath, {
        headers: { 'Accept-Encoding': 'gzip, br;q=0.5, identity;q=0' },
      });
      expect(prefersGzip.headers.get('Content-Encoding')).toBe('br');
      expect(brotliDecompressSync(Buffer.from(await prefersGzip.arrayBuffer()))).toEqual(bytes);
      const raw = await host.request(requestPath);
      expect(raw.headers.has('Content-Encoding')).toBe(false);
      expect(Buffer.from(await raw.arrayBuffer())).toEqual(bytes);
    }
    const raw = await host.request('/g/demo/b1/uncompressed.wasm', { headers: { 'Accept-Encoding': 'br' } });
    expect(raw.headers.has('Content-Encoding')).toBe(false);
    expect(Buffer.from(await raw.arrayBuffer())).toEqual(assets['engine.wasm'].bytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
