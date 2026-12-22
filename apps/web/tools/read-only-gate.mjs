// A browser's only way out: a proxy on this machine that sends on GET and HEAD, and nothing else (#3723). Blocking inside
// the browser is not enough. What a page sends while it is being left, and what a shared worker sends, never reaches
// Playwright's routes. A socket starts as a GET and can carry anything after that, so it is kept back too.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as plainServer, request as plainRequest } from 'node:http';
import { createServer as tlsServer, request as tlsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';

/** Calls between browsers (WebRTC) go past a proxy by themselves, so launch the browser with this too. */
export const NOTHING_PAST_THE_GATE = '--force-webrtc-ip-handling-policy=disable_non_proxied_udp';

/** A certificate for this run only. The browser is told to accept it; the real site's own is checked by the gate. */
export function throwawayCertificate() {
  const directory = mkdtempSync(join(tmpdir(), 'read-only-gate-'));
  const [key, cert] = [join(directory, 'key.pem'), join(directory, 'cert.pem')];
  try {
    const options = '-x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=read-only-gate'.split(' ');
    execFileSync('openssl', ['req', ...options, '-keyout', key, '-out', cert], { stdio: 'pipe' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Lets a page read an answer that the gate gives itself, also on another site. */
const readable = ({ headers }) => ({
  'access-control-allow-origin': headers.origin ?? '*',
  'access-control-allow-credentials': 'true',
  'access-control-allow-methods': headers['access-control-request-method'] ?? 'GET, HEAD',
  'access-control-allow-headers': headers['access-control-request-headers'] ?? '*',
});

/**
 * Start the gate. `held` hears of each request it keeps back, as { method, url }. `options` go to Node's own request to
 * the site: a test's `lookup`, or `rejectUnauthorized: false` for a site on this machine.
 */
export async function openReadOnlyGate({ held, options = {} }) {
  const address = ({ url, headers, socket }) =>
    new URL(url, `${socket.encrypted ? 'https' : 'http'}://${headers.host}`);
  const waiting = new Set();
  const answer = (request, response) => {
    const url = address(request);
    request.resume();
    // The question a browser asks before a request to another site. The site never sees it.
    if (request.method === 'OPTIONS' && request.headers['access-control-request-method'])
      return void response.writeHead(204, readable(request)).end();
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      held({ method: request.method, url });
      return void response.writeHead(405, { ...readable(request), allow: 'GET, HEAD' }).end();
    }
    const headers = { ...request.headers };
    for (const name of ['connection', 'proxy-connection', 'keep-alive', 'content-length', 'transfer-encoding'])
      delete headers[name];
    const send = url.protocol === 'https:' ? tlsRequest : plainRequest;
    waiting.add(url);
    const sent = send(url, { ...options, method: request.method, headers }, (from) => {
      waiting.delete(url);
      response.writeHead(from.statusCode ?? 502, from.headers);
      from.pipe(response);
      from.on('error', () => response.destroy());
    });
    sent.on('error', () => response.destroy());
    response.on('close', () => {
      waiting.delete(url);
      sent.destroy();
    });
    sent.end();
  };
  const refuseSocket = (request, connection) => {
    held({ method: 'socket', url: address(request) });
    connection.end('HTTP/1.1 405 Method Not Allowed\r\nconnection: close\r\n\r\n');
  };
  const inside = [tlsServer(throwawayCertificate()), plainServer()];
  const gate = plainServer(answer);
  for (const server of inside) server.on('request', answer);
  for (const server of [gate, ...inside])
    server.on('upgrade', refuseSocket).on('clientError', (_, one) => one.destroy());
  // The browser asks for a tunnel to each secure site and gets one that ends here. A TLS greeting starts with 0x16.
  gate.on('connect', (_request, connection) => {
    connection.on('error', () => connection.destroy());
    connection.once('data', (first) => {
      connection.pause();
      connection.unshift(first);
      inside[first[0] === 0x16 ? 0 : 1].emit('connection', connection);
      // Not before the server has taken the bytes that are already here.
      process.nextTick(() => connection.resume());
    });
    connection.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  });
  await new Promise((resolve, reject) => gate.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    server: `http://127.0.0.1:${gate.address().port}`,
    /** The addresses that were asked for and haven't begun to answer. */
    waiting: () => [...waiting],
    close() {
      for (const server of [gate, ...inside]) {
        server.close();
        server.closeAllConnections();
      }
    },
  };
}
