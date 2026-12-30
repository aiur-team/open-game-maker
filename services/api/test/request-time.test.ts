import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';

import { UPLOAD_TIME_MS } from '@ogm/contracts';
import { expect, it, onTestFinished, vi } from 'vitest';

import { giveUploadsTime } from '../src/app/request-time.js';

async function slowServer(uploadMs: number, otherMs: number) {
  const server = createServer((request, response) => {
    request.resume();
    request.once('end', () => response.end('whole'));
  });
  giveUploadsTime(server, uploadMs, otherMs);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => void (server.closeAllConnections(), server.close()));
  /** Sends a request whose second half comes after `pauseMs`, and reads the whole answer. */
  const send = (line: string, pauseMs: number) =>
    new Promise<string>((resolve) => {
      let answer = '';
      const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
      socket.write(`${line} HTTP/1.1\r\nhost: x\r\ncontent-length: 4\r\nconnection: close\r\n\r\nab`);
      setTimeout(() => socket.writable && socket.write('cd'), pauseMs).unref();
      socket.on('data', (chunk) => (answer += chunk.toString()));
      socket.on('error', () => undefined);
      socket.once('close', () => resolve(answer));
    });
  return { server, send };
}

it('waits longer for an upload than for any other request', async () => {
  const { server, send } = await slowServer(60_000, 150);
  expect(server.requestTimeout).toBe(60_000);
  expect(await send('POST /api/v1/games/g_1/uploads', 600)).toContain('200 OK');
  for (const line of [
    'POST /api/v1/games/g_1/publish',
    'GET /api/v1/games/g_1/uploads',
    'POST /x/api/v1/games/g_1/uploads',
  ])
    expect(await send(line, 600), line).toContain('408 Request Timeout');
  expect(await send('POST /api/v1/games/g_1/publish', 10)).toContain('200 OK');
});

it('gives an upload the time that gm waits, and keeps the limit of the rest', () => {
  const server = createServer();
  const before = server.requestTimeout;
  giveUploadsTime(server);
  expect([before, server.requestTimeout]).toEqual([300_000, UPLOAD_TIME_MS]);
  expect(UPLOAD_TIME_MS).toBe(15 * 60_000);
});

it('starts no timer for a request without a body', async () => {
  const { server } = await slowServer(60_000, 45_678);
  const timers = vi.spyOn(globalThis, 'setTimeout');
  onTestFinished(() => timers.mockRestore());
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const started = () => timers.mock.calls.filter(([, ms]) => ms === 45_678).length;
  await (await fetch(address)).text();
  expect(started()).toBe(0);
  await (await fetch(address, { method: 'POST', body: 'x' })).text();
  expect(started()).toBe(1);
});
