import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { connect, createServer as createTcpServer } from 'node:net';

import { expect, it } from 'vitest';

import { forbiddenHost } from '../src/qa-multiplayer-config.js';
import { proxyTarget, startMultiplayerProxy } from '../src/qa-multiplayer-proxy.js';
import { fixedQaEmail, inviteOnOrigin } from '../src/qa-multiplayer-room.js';

it('uses the selected preview origin for invitations issued with a public origin', () => {
  expect(inviteOnOrigin('https://makeopen.games/join/abc_123', 'http://127.0.0.1:4317')).toBe(
    'http://127.0.0.1:4317/join/abc_123',
  );
  expect(inviteOnOrigin('https://makeopen.games/castle-game/join/12bc34', 'http://127.0.0.1:4317')).toBe(
    'http://127.0.0.1:4317/castle-game/join/12bc34',
  );
  expect(() => inviteOnOrigin('https://makeopen.games/join/abc?x=1', 'http://127.0.0.1:4317')).toThrow();
});

it('blocks public hosts with terminal DNS dots', () => {
  expect(forbiddenHost('https://weaver.makeopen.games.')).toBe(true);
  expect(forbiddenHost('wss://example.netlify.app./socket')).toBe(true);
  expect(forbiddenHost('http://127.0.0.1:4317')).toBe(false);
});

it('refuses a redirected public destination before opening an upstream socket', async () => {
  const upstream = createServer((_req, res) => {
    res.writeHead(302, { location: 'https://example.netlify.app./next' }).end();
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const port = (upstream.address() as { port: number }).port;
  const blocked = { count: 0 };
  const proxy = await startMultiplayerProxy(blocked);
  const proxyPort = Number(new URL(proxy.url).port);
  const get = (path: string) =>
    new Promise<{ status: number; location?: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: proxyPort, path }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location }));
      });
      req.on('error', reject);
      req.end();
    });
  try {
    const redirect = await get(`http://127.0.0.1:${port}/redirect`);
    expect(redirect.status).toBe(302);
    expect((await get(redirect.location!)).status).toBe(403);
    expect(blocked.count).toBe(1);
  } finally {
    await proxy.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

it('closes an established upstream tunnel when the proxy stops', async () => {
  let upstreamSocket;
  const upstream = createTcpServer((socket) => {
    upstreamSocket = socket;
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const blocked = { count: 0 };
  const proxy = await startMultiplayerProxy(blocked);
  const client = connect(Number(new URL(proxy.url).port), '127.0.0.1');
  await once(client, 'connect');
  client.write(`CONNECT 127.0.0.1:${(upstream.address() as { port: number }).port} HTTP/1.1\r\nHost: local\r\n\r\n`);
  await once(client, 'data');
  expect(upstreamSocket).toBeDefined();
  const closed = once(upstreamSocket!, 'close');
  await proxy.close();
  await closed;
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

it('forwards local WebSocket upgrades through the same destination guard', async () => {
  const upstream = createServer();
  upstream.on('upgrade', (_req, socket) =>
    socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'),
  );
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const proxy = await startMultiplayerProxy({ count: 0 });
  const client = connect(Number(new URL(proxy.url).port), '127.0.0.1');
  await once(client, 'connect');
  const port = (upstream.address() as { port: number }).port;
  client.write(
    `GET http://127.0.0.1:${port}/room HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
  );
  const [data] = (await once(client, 'data')) as [Buffer];
  expect(data.toString()).toContain('101 Switching Protocols');
  client.destroy();
  await proxy.close();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

it('accepts only the exact fixed QA account addresses', () => {
  expect(fixedQaEmail('qa-health-maker@example.test', 'maker', 'example.test')).toBe(true);
  expect(fixedQaEmail('qa-health-maker@other.test', 'maker', 'example.test')).toBe(false);
  expect(fixedQaEmail('qa-health-player@example.test', 'maker', 'example.test')).toBe(false);
});

it('preserves an explicit port 80 on CONNECT authorities', () => {
  expect(proxyTarget('127.0.0.1:80', 443, [])).toEqual({ hostname: '127.0.0.1', port: 80 });
  expect(proxyTarget('127.0.0.1:443', 443, [])).toEqual({ hostname: '127.0.0.1', port: 443 });
});
