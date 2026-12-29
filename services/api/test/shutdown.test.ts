import { createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { shutdown, type ShutdownPlan } from '../src/app/shutdown.js';
import type { LogLine } from '../src/app/types.js';

async function listening(handler: Parameters<typeof createServer>[1]): Promise<Server> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

/** Opens a request and resolves once the response headers arrived; the body stays open. */
function openStream(server: Server): Promise<void> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const request = get({ host: '127.0.0.1', port, path: '/events' }, () => resolve());
    request.on('error', (error) => (error.message === 'socket hang up' ? undefined : reject(error)));
  });
}

function plan(servers: Server[], drains: Record<string, Promise<unknown> | null>) {
  const lines: LogLine[] = [];
  const calls: string[] = [];
  let exited: (code: number) => void = () => {};
  const exit = new Promise<number>((resolve) => (exited = resolve));
  return {
    lines,
    calls,
    exit,
    run: (overrides: Partial<ShutdownPlan> = {}) =>
      shutdown({
        stop: () => calls.push('stop'),
        drains: () => {
          calls.push('drains');
          return drains;
        },
        servers,
        close: () => calls.push('close'),
        log: (line) => lines.push(line),
        exit: (code) => {
          calls.push(`exit ${code}`);
          exited(code);
        },
        ...overrides,
      }),
  };
}

describe('API shutdown on SIGTERM (#2377)', () => {
  it('cuts an open SSE stream and exits within the deadline when work never drains', async () => {
    const server = await listening((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': open\n\n');
    });
    await openStream(server);
    const shutdownPlan = plan([server], { feed: new Promise(() => {}), done: Promise.resolve(), none: null });

    const startedAt = Date.now();
    await shutdownPlan.run({ requestGraceMs: 100, deadlineMs: 400 });

    expect(await shutdownPlan.exit).toBe(0);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(shutdownPlan.calls).toEqual(['stop', 'drains', 'close', 'exit 0']);
    expect(server.listening).toBe(false);
    expect(shutdownPlan.lines).toContainEqual({ event: 'shutdown_forced', pending: ['feed'] });
  });

  it('exits at once when the servers close and the work drains', async () => {
    const server = await listening((_request, response) => response.end('ok'));
    const shutdownPlan = plan([server], { feed: Promise.resolve(), failed: Promise.reject(new Error('x')) });

    const startedAt = Date.now();
    await shutdownPlan.run({ requestGraceMs: 5_000, deadlineMs: 10_000 });

    expect(await shutdownPlan.exit).toBe(0);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(shutdownPlan.lines.map(({ event }) => event)).toEqual(['shutdown_started', 'shutdown_done']);
  });

  it('still closes and exits when stopping a poller throws', async () => {
    const server = await listening((_request, response) => response.end('ok'));
    const lines: LogLine[] = [];
    let code: number | undefined;
    let closed = false;
    await shutdown({
      stop: () => {
        throw new TypeError('boom');
      },
      drains: () => ({}),
      servers: [server],
      close: () => (closed = true),
      log: (line) => lines.push(line),
      exit: (value) => (code = value),
    });
    expect(code).toBe(0);
    expect(closed).toBe(true);
    expect(lines).toContainEqual({ event: 'shutdown_stop_error', error: 'TypeError' });
  });

  it('keeps serving while a publish finishes, then stops (#3694)', async () => {
    const server = await listening((_request, response) => response.end('ok'));
    const { port } = server.address() as AddressInfo;
    const publish = Promise.withResolvers<void>();
    const shutdownPlan = plan([server], {});
    const stopped = shutdownPlan.run({ publishes: () => publish.promise, requestGraceMs: 100, deadlineMs: 200 });

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await (await fetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' } })).text()).toBe('ok');
    expect(shutdownPlan.calls).toEqual([]);

    publish.resolve();
    await stopped;
    expect(shutdownPlan.calls).toEqual(['stop', 'drains', 'close', 'exit 0']);
  });

  it('stops anyway when a publish outlasts its limit', async () => {
    const server = await listening((_request, response) => response.end('ok'));
    const shutdownPlan = plan([server], {});
    await shutdownPlan.run({ publishes: () => new Promise(() => {}), publishGraceMs: 50 });
    expect(await shutdownPlan.exit).toBe(0);
    expect(shutdownPlan.lines).toContainEqual({ event: 'shutdown_publish_cut' });
  });
});
