import { createServer, request as httpRequest } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import { forbiddenHost } from './qa-multiplayer-config.js';

export function proxyTarget(
  value: string,
  fallbackPort: number,
  publicOrigins: readonly string[],
): { hostname: string; port: number } | undefined {
  try {
    const url = new URL(value.includes('://') ? value : `${fallbackPort === 443 ? 'https' : 'http'}://${value}`);
    const port = url.port ? Number(url.port) : fallbackPort;
    if (
      forbiddenHost(url.href, publicOrigins) ||
      url.username ||
      url.password ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    )
      return undefined;
    return { hostname: url.hostname.replace(/^\[|\]$/gu, ''), port };
  } catch {
    return undefined;
  }
}

function closeTogether(client: Duplex, upstream: Socket): void {
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
  client.on('close', () => upstream.destroy());
  upstream.on('close', () => client.destroy());
}

/** Validate the destination before opening any socket; an HTTP redirect must pass this boundary again. */
export async function startMultiplayerProxy(
  blocked: {
    count: number;
  },
  publicOrigins: readonly string[] = [],
): Promise<{ url: string; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const destination = url.protocol === 'http:' ? proxyTarget(url.href, 80, publicOrigins) : undefined;
    if (!destination) {
      blocked.count += 1;
      res.writeHead(403).end();
      return;
    }
    const upstream = httpRequest(
      { ...destination, method: req.method, path: `${url.pathname}${url.search}`, headers: req.headers },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  server.on('connect', (req, client, head) => {
    const destination = proxyTarget(req.url ?? '', 443, publicOrigins);
    if (!destination) {
      blocked.count += 1;
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect(destination.port, destination.hostname, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    closeTogether(client, upstream);
  });
  server.on('upgrade', (req, client, head) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '', `http://${req.headers.host ?? ''}`);
    } catch {
      client.destroy();
      return;
    }
    const destination = ['http:', 'ws:'].includes(url.protocol) ? proxyTarget(url.href, 80, publicOrigins) : undefined;
    if (!destination) {
      blocked.count += 1;
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect(destination.port, destination.hostname, () => {
      const headers: string[] = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i]?.toLowerCase() !== 'proxy-connection')
          headers.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      upstream.write(
        `${req.method} ${url.pathname}${url.search} HTTP/${req.httpVersion}\r\n${headers.join('\r\n')}\r\n\r\n`,
      );
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    closeTogether(client, upstream);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('could not start the QA proxy');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const socket of sockets) socket.destroy();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
