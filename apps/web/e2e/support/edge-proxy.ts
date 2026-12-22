import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';

/**
 * An HTTP CONNECT proxy that sends every *.test host to the test edge: WebKit has no host-resolver flag. A host in
 * `cutOff` can't be reached, as from a device outside a private network: it is refused at once, or never answers.
 */
export async function startEdgeProxy(
  edgePort: number,
  cutOff: ReadonlyMap<string, 'refused' | 'silent' | 'answered'> = new Map(),
): Promise<Server> {
  const proxy = createServer((_request, response) => response.writeHead(405).end());
  // Tunnelled sockets leave the HTTP server's bookkeeping, so close() would wait on them forever (a WebKit teardown hang).
  const sockets = new Set<Duplex>();
  const track = <T extends Duplex>(socket: T): T => {
    sockets.add(socket.once('close', () => sockets.delete(socket)));
    return socket;
  };
  const close = proxy.close.bind(proxy);
  proxy.close = (callback) => {
    for (const socket of sockets) socket.destroy();
    return close(callback);
  };
  proxy.on('connect', (request, client, head) => {
    track(client);
    if (!new RegExp(`^[a-z0-9.-]+\\.test:(?:${edgePort}|443)$`, 'u').test(request.url ?? '')) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const unreachable = cutOff.get(request.url!.split(':')[0]!);
    if (unreachable) {
      /* No 502: WebKit on Linux passes the proxy's answer on as the server's own, and then the server seems to be there. */
      if (unreachable === 'refused') client.destroy();
      if (unreachable === 'answered') client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      return;
    }
    const upstream = track(
      connect(edgePort, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      }),
    );
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  return proxy;
}

/** Teardown that fails naming the step that stalls, instead of eating the test timeout. */
export async function bounded(step: string, work: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const stalled = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`teardown: ${step} still running after 30s`)), 30_000);
  });
  await Promise.race([work, stalled]).finally(() => clearTimeout(timer));
}
