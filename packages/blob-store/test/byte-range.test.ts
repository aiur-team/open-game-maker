import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { FsBlobStore, serveAuthorizedBlob, type BlobHash } from '../src/index.js';

let root: string;
let store: FsBlobStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-blob-range-'));
  store = new FsBlobStore({
    root,
    signingKey: 'range-test-signing-key-with-32-bytes-or-more',
    publicOrigin: 'https://example.test:8443',
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test('serves the part of a blob that a Range header asks for', async () => {
  const { hash } = await store.put(new TextEncoder().encode('0123456789'), 'video/mp4');
  const part = await serveAuthorizedBlob(store, hash, 'bytes=4-6');
  expect(part.status).toBe(206);
  expect(part.headers).toMatchObject({
    'Accept-Ranges': 'bytes',
    'Content-Length': '3',
    'Content-Range': 'bytes 4-6/10',
    'Content-Type': 'video/mp4',
  });
  expect(await text(part.stream!)).toBe('456');
});

test('names the size of a blob when it has no such part', async () => {
  const { hash } = await store.put(new TextEncoder().encode('0123456789'), 'video/mp4');
  expect(await serveAuthorizedBlob(store, hash, 'bytes=10-')).toEqual({
    status: 416,
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes */10' },
  });
});

test('has no part of a blob that is not there', async () => {
  const missing = `sha256:${'0'.repeat(64)}` as BlobHash;
  expect(await serveAuthorizedBlob(store, missing, 'bytes=0-1')).toEqual({ status: 404, headers: {} });
});
