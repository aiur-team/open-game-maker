import { createServer } from 'node:http';
import { createServer as listen } from 'node:net';
import type { AddressInfo } from 'node:net';

import { webkit, type Browser } from 'playwright';
import { afterEach, expect, it, vi } from 'vitest';

import { openSafari } from '../app-capture/safari';
import { launchWebkit } from '../src/browser';

vi.mock('../src/browser', () => ({ launchWebkit: vi.fn(async () => 'local') }));
afterEach(() => vi.restoreAllMocks());

const SECRET = 'a'.repeat(32);

it('plays on this computer, without a word about it, where no other one is named', async () => {
  expect(await openSafari('')).toEqual({ browser: 'local', where: '' });
});

it('plays on the other computer, which reaches the page through this one only', async () => {
  const connect = vi.spyOn(webkit, 'connect').mockResolvedValue('remote' as unknown as Browser);
  const opened = await openSafari(`ws://100.64.0.7:9323/${SECRET}`);
  expect(opened).toEqual({ browser: 'remote', where: "; Safari's engine on another computer" });
  expect(connect.mock.calls[0]![1]).toMatchObject({ exposeNetwork: '<loopback>' });
});

/** A computer that is there, and turns the connection down as for a wrong path or another version of Playwright. */
async function refusing(): Promise<{ port: number; close(): void }> {
  const server = createServer((_request, response) => response.writeHead(400).end());
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { port: (server.address() as AddressInfo).port, close: () => server.close() };
}

it('plays on this computer when the other one is off or refuses, says which, and never names the address', async () => {
  vi.mocked(launchWebkit).mockResolvedValue('local' as unknown as Browser);
  const off = await openSafari(`ws://127.0.0.1:1/${SECRET}`);
  /* An SSH tunnel to a computer whose server is off takes the connection, and then cuts it. */
  const tunnel = listen((line) => line.destroy());
  await new Promise<void>((done) => tunnel.listen(0, '127.0.0.1', done));
  const cut = await openSafari(`ws://127.0.0.1:${(tunnel.address() as AddressInfo).port}/${SECRET}`);
  tunnel.close();
  const server = await refusing();
  const refused = await openSafari(`ws://127.0.0.1:${server.port}/${SECRET}`);
  server.close();
  expect(off).toEqual({
    browser: 'local',
    where: "; Safari's engine on this computer, as the other one did not answer",
  });
  expect(cut).toEqual(off);
  expect(refused).toEqual({ browser: 'local', where: "; Safari's engine on this computer, as the other one refused" });
});
