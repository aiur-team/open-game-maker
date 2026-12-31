import type { IncomingMessage, Server } from 'node:http';

import { UPLOAD_TIME_MS } from '@ogm/contracts';

const isUpload = ({ method, url }: IncomingMessage) =>
  method === 'POST' && /^\/api\/v1\/games\/[^/?]+\/uploads(?:\?|$)/u.test(url ?? '');

/**
 * Gives a finished build from a slow line its time (#4698). Node knows one limit for a whole server, so that one is
 * raised, and every other request keeps the limit it had.
 */
export function giveUploadsTime(server: Server, uploadMs = UPLOAD_TIME_MS, otherMs = server.requestTimeout): void {
  server.requestTimeout = uploadMs;
  if (!otherMs) return;
  server.on('request', (request) => {
    /* Only a body can still be on its way here. */
    const { 'content-length': length, 'transfer-encoding': chunked } = request.headers;
    if (!(Number(length) > 0 || chunked) || isUpload(request)) return;
    const timer = setTimeout(() => {
      /* What Node itself answers. */
      if (!request.complete) {
        request.socket.write('HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n');
        request.socket.destroySoon();
      }
    }, otherMs);
    timer.unref();
    for (const event of ['end', 'close']) request.once(event, () => clearTimeout(timer));
  });
}
