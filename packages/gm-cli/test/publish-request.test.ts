import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { REFUSED_WAIT_MS, request, RequestTimeout, RequestUncertain } from '../src/publish-request.js';

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

function listen(handler: Parameters<typeof createServer>[1], port = 0): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done((server.address() as AddressInfo).port)));
}

/** A port nothing listens on, so a connection to it is refused. */
async function freePort(): Promise<number> {
  const server = createServer();
  const port = await new Promise<number>((done) =>
    server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)),
  );
  await new Promise((done) => server.close(done));
  return port;
}

const upload = (signalMs = 10_000): RequestInit => ({
  method: 'POST',
  body: 'archive',
  signal: AbortSignal.timeout(signalMs),
});

describe('publish request waits out an API restart (#3525)', () => {
  it('waits out an API restart and sends the build exactly once', async () => {
    const port = await freePort();
    const builds: string[] = [];
    const told: string[] = [];
    setTimeout(() => {
      void listen((req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          builds.push(body);
          res.writeHead(201).end('{"buildId":"build_1"}');
        });
      }, port);
    }, 2_500);

    const answer = await request(`http://127.0.0.1:${port}/internal/operator/games/blobs/builds`, upload(), {
      refusedWaitMs: REFUSED_WAIT_MS,
      refusedPauseMs: 200,
      notify: (line) => told.push(line),
    });

    expect(answer).toEqual({ status: 201, body: '{"buildId":"build_1"}' });
    expect(builds).toEqual(['archive']);
    expect(told).toEqual([`the API at http://127.0.0.1:${port} refused the connection; waiting up to 180 s for it`]);
  });

  it('ends the wait with the refused error when the API never comes back', async () => {
    const port = await freePort();
    const told: string[] = [];
    const url = `http://127.0.0.1:${port}/internal/operator/games/blobs/builds`;
    const started = Date.now();

    const sent = request(url, upload(), { refusedWaitMs: 800, refusedPauseMs: 100, notify: (line) => told.push(line) });

    await expect(sent).rejects.toBeInstanceOf(RequestUncertain);
    await expect(sent).rejects.toThrow(
      new RegExp(`^no answer from ${url.replaceAll('/', '\\/')}: fetch failed \\(ECONNREFUSED: .+\\)$`),
    );
    expect(told).toHaveLength(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(700);
  });

  it('does not wait for a caller that has not asked to', async () => {
    const port = await freePort();
    const told: string[] = [];
    const started = Date.now();

    await expect(
      request(`http://127.0.0.1:${port}/x`, upload(), { notify: (line) => told.push(line) }),
    ).rejects.toThrow(/ECONNREFUSED/);
    expect(told).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("stops waiting when the request's own time runs out", async () => {
    const port = await freePort();
    const started = Date.now();

    await expect(
      request(`http://127.0.0.1:${port}/x`, upload(500), {
        refusedWaitMs: REFUSED_WAIT_MS,
        refusedPauseMs: 100,
        notify: () => {},
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe('publish request never re-sends what the API may have acted on (#3525)', () => {
  it('never sends a timed-out request twice', async () => {
    let received = 0;
    const port = await listen(() => {
      received += 1;
    });

    await expect(
      request(`http://127.0.0.1:${port}/x`, upload(400), {
        refusedWaitMs: REFUSED_WAIT_MS,
        refusedPauseMs: 50,
        notify: () => {},
      }),
    ).rejects.toBeInstanceOf(RequestTimeout);
    await new Promise((done) => setTimeout(done, 300));
    expect(received).toBe(1);
  });

  it('never sends a request twice when its answer breaks off', async () => {
    let received = 0;
    const port = await listen((req, res) => {
      received += 1;
      res.writeHead(201, { 'content-length': '100' });
      res.write('{"buildId":');
      setTimeout(() => res.destroy(), 50);
    });

    const sent = request(`http://127.0.0.1:${port}/x`, upload(), {
      refusedWaitMs: REFUSED_WAIT_MS,
      refusedPauseMs: 50,
      notify: () => {},
    });

    await expect(sent).rejects.toBeInstanceOf(RequestUncertain);
    await expect(sent).rejects.toThrow(/broke off \(HTTP 201\)/);
    await new Promise((done) => setTimeout(done, 300));
    expect(received).toBe(1);
  });
});
