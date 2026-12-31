import type { CommitOp } from '@ogm/contracts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';

import { CommitUnavailable, HttpCommitClient } from '../src/releases/commit-client.js';

const operation: CommitOp = {
  kind: 'release',
  gameId: 'g_1',
  sha: 'a'.repeat(40),
  semver: '1.0.0',
  changelog: 'Updates',
};

const forkOperation: CommitOp = {
  kind: 'create_game',
  gameId: 'g_2',
  slug: 'copy',
  templateRef: 't_1',
  visibility: 'private',
  from: { gameId: 'g_1', sha: 'a'.repeat(40) },
};

describe('release commit client', () => {
  it('posts a validated operation with the service token', async () => {
    const fetcher = vi.fn(async () => Response.json({ ok: true, sha: 'b'.repeat(40) }));
    const client = new HttpCommitClient('http://127.0.0.1:4301', 'secret-token', fetcher);

    await expect(client.execute(operation)).resolves.toEqual({ ok: true, sha: 'b'.repeat(40) });
    const [url, request] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('http://127.0.0.1:4301/internal/commit');
    expect(request.headers).toMatchObject({ authorization: 'Bearer secret-token' });
    expect(JSON.parse(request.body as string)).toEqual(operation);
  });

  it('turns transport failures into an unavailable error', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
    const client = new HttpCommitClient('http://127.0.0.1:4301', 'secret-token', fetcher, [0, 0]);

    await expect(client.execute(operation)).rejects.toBeInstanceOf(CommitUnavailable);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  // og#1641: one GitHub 500 inside the commit service failed a Blobs publish that had passed every check.
  it('asks again when the service answers a 5xx, and returns the later result', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ ok: true, sha: 'b'.repeat(40) }));
    const client = new HttpCommitClient('http://127.0.0.1:4301', 'secret-token', fetcher, [0, 0]);

    await expect(client.execute(operation)).resolves.toEqual({ ok: true, sha: 'b'.repeat(40) });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('never repeats a create_game, a lost response or a 4xx, which may have taken effect or will not change', async () => {
    const create: CommitOp = {
      kind: 'create_game',
      gameId: 'g_1',
      slug: 'blobs',
      templateRef: 't_1',
      visibility: 'private',
    };
    for (const [op, answer] of [
      [create, async () => new Response(null, { status: 502 })],
      [operation, async () => Promise.reject(new Error('socket hang up'))],
      [operation, async () => new Response(null, { status: 400 })],
    ] as const) {
      const fetcher = vi.fn(answer);
      const client = new HttpCommitClient('http://127.0.0.1:4301', 'secret-token', fetcher, [0, 0]);
      await expect(client.execute(op)).rejects.toBeInstanceOf(CommitUnavailable);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  // og#1641: Blobs' design fold took over 30 s and committed after the API had already reported it failed.
  // #3407: a release's host library check takes about 10 min, inside the CLI's 300 s upload + 20 min recovery window.
  it('gives a release and a fork 20 min, a design fold 4 min, and other operations 30 s', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetcher = vi.fn(async () => Response.json({ ok: true, sha: 'b'.repeat(40) }));
    const client = new HttpCommitClient('http://127.0.0.1:4301', 'secret-token', fetcher, [0, 0]);
    try {
      await client.execute(operation);
      await client.execute({ kind: 'fold_design', gameId: 'g_1', base: 'a'.repeat(40), files: [] });
      await client.execute(forkOperation);
      await client.execute({ kind: 'set_visibility', gameId: 'g_1', visibility: 'public' });
      expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([1_200_000, 240_000, 1_200_000, 30_000]);
    } finally {
      timeout.mockRestore();
    }
  });

  // #3492: fetch's default dispatcher gave up on headers after 300 s, so every Blobs release that took longer failed
  // with `fetch failed` while the commit service went on to tag it. A real server holds the answer past that mark.
  it('waits past 300 s for a release answer from a real service', async () => {
    let answer!: () => void;
    const server = createServer((request, response) => {
      request.resume();
      answer = () =>
        response.setHeader('content-type', 'application/json').end(JSON.stringify({ ok: true, sha: 'b'.repeat(40) }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
    try {
      const client = new HttpCommitClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'secret-token');
      const result = client.execute(operation).then(
        (value) => value,
        (error: Error) => error,
      );
      for (let elapsed = 0; elapsed < 330_000; elapsed += 10_000) {
        await vi.advanceTimersByTimeAsync(10_000);
        await new Promise((resolve) => setImmediate(resolve));
      }
      answer();
      expect(await result).toEqual({ ok: true, sha: 'b'.repeat(40) });
    } finally {
      vi.useRealTimers();
      server.closeAllConnections();
      server.close();
    }
  });
});
