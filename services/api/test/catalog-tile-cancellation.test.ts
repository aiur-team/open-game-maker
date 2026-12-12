import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { optimizedThumbnail } from '../src/catalog/thumbnail-cache.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

it('removes abandoned queued thumbnails so the current view starts next', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-tile-cancel-'));
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#cd1234' } })
    .png()
    .toBuffer();
  const gates = Array.from({ length: 5 }, () => deferred<Buffer>());
  const controllers = Array.from({ length: 5 }, () => new AbortController());
  const started: number[] = [];
  const arrived = vi.fn();
  const launch = (index: number) =>
    optimizedThumbnail(
      root,
      {
        identity: `source-${index}`,
        async load() {
          started.push(index);
          return gates[index]!.promise;
        },
      },
      {
        signal: controllers[index]!.signal,
        beforeGenerate: async () => {
          arrived(index);
          return true;
        },
      },
    );
  const requests = [launch(0), launch(1)];
  try {
    await vi.waitFor(() => expect(started).toHaveLength(2));
    requests.push(launch(2), launch(3), launch(4));
    for (const request of requests) void request.catch(() => undefined);
    await vi.waitFor(() => expect(arrived).toHaveBeenCalledTimes(5));
    controllers[2]!.abort();
    controllers[3]!.abort();
    let abandoned = 0;
    void requests[2]!.catch(() => {
      abandoned++;
    });
    void requests[3]!.catch(() => {
      abandoned++;
    });
    await vi.waitFor(() => expect(abandoned).toBe(2), { timeout: 1_000 });
    await expect(requests[2]).rejects.toMatchObject({ name: 'AbortError' });
    await expect(requests[3]).rejects.toMatchObject({ name: 'AbortError' });
    gates[started[0]!]!.resolve(png);
    await vi.waitFor(() => expect(started).toContain(4));
    expect(started).not.toContain(2);
    expect(started).not.toContain(3);
    gates[0]!.resolve(png);
    gates[1]!.resolve(png);
    gates[4]!.resolve(png);
    expect((await requests[4]!).bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
  } finally {
    for (const gate of gates) gate.resolve(png);
    for (const controller of controllers) controller.abort();
    await Promise.allSettled(requests);
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps shared work alive when one viewer cancels but another still needs it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-tile-shared-'));
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#1278ab' } })
    .png()
    .toBuffer();
  const gate = deferred<Buffer>();
  const source = { identity: 'shared', load: vi.fn(() => gate.promise) };
  const first = new AbortController();
  const second = new AbortController();
  const a = optimizedThumbnail(root, source, { signal: first.signal });
  const b = optimizedThumbnail(root, source, { signal: second.signal });
  void a.catch(() => undefined);
  try {
    await vi.waitFor(() => expect(source.load).toHaveBeenCalledOnce());
    first.abort();
    let abandoned = false;
    void a.catch(() => {
      abandoned = true;
    });
    await vi.waitFor(() => expect(abandoned).toBe(true), { timeout: 1_000 });
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    gate.resolve(png);
    expect((await b).bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
    expect(source.load).toHaveBeenCalledOnce();
  } finally {
    gate.resolve(png);
    first.abort();
    second.abort();
    await Promise.allSettled([a, b]);
    await rm(root, { recursive: true, force: true });
  }
});
