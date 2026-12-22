// @vitest-environment node
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { get, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { createPreviewServer } from '../tools/preview-server.mjs';

const SCRIPT = `export const text = '${'preview '.repeat(5_000)}';`;
const HASHED = '/assets/app-Abc123xy.js';
let dir: string;
let port: number;
let preview: Server;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ogm-preview-static-'));
  await mkdir(join(dir, 'assets'));
  await mkdir(join(dir, 'town'));
  await writeFile(join(dir, HASHED), SCRIPT);
  await writeFile(join(dir, 'town', 'scene.json'), JSON.stringify(SCRIPT));
  await writeFile(join(dir, 'town', 'models.bin.gz'), SCRIPT);
  await writeFile(join(dir, 'ogm-build.json'), '{}');
  preview = createPreviewServer({ dir, api: 'http://127.0.0.1:9' });
  await new Promise<void>((done) => preview.listen(0, '127.0.0.1', done));
  port = (preview.address() as AddressInfo).port;
});
afterAll(async () => {
  preview.close();
  await rm(dir, { recursive: true, force: true });
});

/** `fetch` unpacks gzip, so read the bytes as they were sent. */
const read = (path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });

it('answers an unchanged file with a 304 and a restaged one with its body (#3033)', async () => {
  const path = '/town/scene.json';
  const first = await read(path);
  expect(first.headers.etag).toMatch(/^W\/"/u);
  // Last-Modified would let a browser reuse the file for a while without asking.
  expect(first.headers['last-modified']).toBeUndefined();
  const ask = { 'if-none-match': first.headers.etag! };
  const again = await read(path, ask);
  expect(again.status).toBe(304);
  expect(again.body).toHaveLength(0);

  const later = new Date(Date.now() + 60_000);
  await utimes(join(dir, path), later, later);
  expect((await read(path, ask)).status).toBe(200);
});

it('keeps the tag of a content-hashed asset across deploys', async () => {
  const { etag } = (await read(HASHED)).headers;
  const later = new Date(Date.now() + 60_000);
  await utimes(join(dir, HASHED), later, later);
  expect((await read(HASHED, { 'if-none-match': etag! })).status).toBe(304);
});

it('never lets the build marker be reused', async () => {
  const marker = await read('/ogm-build.json');
  expect(marker.headers['cache-control']).toBe('no-store');
  expect(marker.headers.etag).toBeUndefined();
});

it('compresses text for a browser that accepts gzip, and nothing that is already packed', async () => {
  const accept = { 'accept-encoding': 'gzip, br' };
  const script = await read(HASHED, accept);
  expect(script.headers['content-encoding']).toBe('gzip');
  expect(script.headers.vary).toBe('Accept-Encoding');
  expect(script.body.length).toBeLessThan(SCRIPT.length / 10);
  expect(gunzipSync(script.body).toString()).toBe(SCRIPT);

  expect((await read(HASHED)).body.toString()).toBe(SCRIPT);
  const packed = await read('/town/models.bin.gz', accept);
  expect(packed.headers['content-encoding']).toBeUndefined();
  expect(packed.body.toString()).toBe(SCRIPT);
});
