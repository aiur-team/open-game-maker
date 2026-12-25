// One player's own connection: a proxy that carries only that player's browser, so a run can cut it and bring it back.
// Emulated offline mode leaves an open WebSocket alone; closing the sockets is what losing the network does.
import { createServer } from 'node:http';
import { connect, type Socket } from 'node:net';

import { isPublicAppOrigin } from './qa-app-origin.ts';

export type Link = { url: string; cut(): void; restore(): void; close(): void };

export async function openLink(allowPublic: boolean): Promise<Link> {
  const sockets = new Set<Socket>();
  let down = false;
  const server = createServer((_, response) => response.writeHead(403).end());
  server.on('connection', (socket) => {
    if (down) return void socket.destroy();
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('connect', (request, client, head) => {
    const target = URL.canParse(`https://${request.url}`) ? new URL(`https://${request.url}`) : undefined;
    if (!target || (!allowPublic && isPublicAppOrigin(target.origin)))
      return void client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const upstream = connect(Number(target.port || 443), target.hostname.replace(/^\[|\]$/gu, ''), () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    for (const [one, other] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      one.on('error', () => other.destroy());
      one.on('close', () => other.destroy());
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no proxy port');
  const drop = () => {
    for (const socket of sockets) socket.destroy();
  };
  return {
    url: `http://127.0.0.1:${address.port}`,
    cut() {
      down = true;
      drop();
    },
    restore() {
      down = false;
    },
    close() {
      drop();
      server.close();
    },
  };
}
