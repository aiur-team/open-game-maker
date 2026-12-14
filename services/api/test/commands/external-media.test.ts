import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ExternalMediaRefused,
  fetchExternalMedia,
  isPublicAddress,
  type ExternalMediaPolicy,
} from '../../src/commands/external-media.js';

// An aiur Command's outside media URL is chosen by a worker, and the API fetches it to copy it into the blob store
// (#1910). A URL that pointed the API at the host itself, the tailnet or a cloud metadata address would turn the review
// deck into a way to read internal services, so every such address is refused, also behind a redirect.

const options = (accept = ['image/']) => ({ accept, maxBytes: 1024, signal: AbortSignal.timeout(5_000) });

describe('outside media addresses', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.178',
    '169.254.169.254',
    '100.89.62.105',
    '0.0.0.0',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    'fd00::1',
    'fe80::1',
    '2002:7f00:1::1',
    'not-an-address',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '140.82.112.3', '2606:4700:4700::1111'])('allows public %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    'http://media.example.test/a.png',
    'https://user:secret@media.example.test/a.png',
    'https://media.example.test:8443/a.png',
    'https://127.0.0.1/a.png',
    'https://[::1]/a.png',
    'https://[::ffff:7f00:1]/a.png',
    'https://169.254.169.254/latest/meta-data',
    'https://100.100.100.100/a.png',
    'https://localhost/a.png',
    'https://2130706433/a.png',
    'file:///etc/passwd',
    'not a url',
  ])('never fetches %s', async (url) => {
    await expect(fetchExternalMedia(url, options())).rejects.toBeInstanceOf(ExternalMediaRefused);
  });
});

describe('fetching an outside media file', () => {
  let server: Server;
  let base: string;
  // The local server stands in for a public host: only its own loopback address counts as public here, so a redirect to
  // any other address is still a private one.
  const policy: ExternalMediaPolicy = {
    protocols: ['http:'],
    ports: [],
    allowAddress: (address) => address === '127.0.0.1',
  };

  beforeAll(async () => {
    server = createServer((request, response) => {
      const port = (server.address() as AddressInfo).port;
      const routes: Record<string, () => void> = {
        '/a.png': () => response.writeHead(200, { 'content-type': 'image/png; charset=binary' }).end('png'),
        '/hop': () => response.writeHead(302, { location: '/a.png' }).end(),
        '/private': () => response.writeHead(302, { location: `http://127.0.0.2:${port}/a.png` }).end(),
        '/loop': () => response.writeHead(302, { location: '/loop' }).end(),
        '/page': () => response.writeHead(200, { 'content-type': 'text/html' }).end('<script></script>'),
        '/svg': () => response.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg/>'),
        '/big': () =>
          response.writeHead(200, { 'content-type': 'image/png', 'content-length': '4096' }).end('x'.repeat(4096)),
        '/gone': () => response.writeHead(404).end(),
      };
      (routes[request.url ?? ''] ?? routes['/gone']!)();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('returns the file and its checked type', async () => {
    const file = await fetchExternalMedia(`${base}/a.png`, options(), policy);
    expect(file.mime).toBe('image/png');
    expect(await new Response(file.body).text()).toBe('png');
  });

  it('follows a redirect to an allowed address', async () => {
    const file = await fetchExternalMedia(`${base}/hop`, options(), policy);
    expect(await new Response(file.body).text()).toBe('png');
  });

  it.each([
    ['a redirect to a private address', '/private', 'address not allowed'],
    ['a redirect loop', '/loop', 'bad redirect'],
    ['a page instead of a picture', '/page', 'type not allowed'],
    ['an SVG, which could carry script', '/svg', 'type not allowed'],
    ['a file larger than the limit', '/big', 'too large'],
    ['a missing file', '/gone', 'status 404'],
  ])('refuses %s', async (_name, path, message) => {
    await expect(fetchExternalMedia(`${base}${path}`, options(), policy)).rejects.toThrow(message);
  });

  it('refuses a clip where a picture was declared', async () => {
    await expect(fetchExternalMedia(`${base}/a.png`, options(['video/']), policy)).rejects.toThrow('type not allowed');
  });
});
