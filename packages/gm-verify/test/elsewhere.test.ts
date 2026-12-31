import { createServer } from 'node:http';
import { createServer as listen } from 'node:net';
import type { AddressInfo } from 'node:net';

import { chromium, webkit, type Browser } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openBrowser } from '../app-capture/elsewhere';

afterEach(() => vi.restoreAllMocks());

const SECRET = 'a'.repeat(32);
const own = async () => 'local' as unknown as Browser;

/** A computer that is there, and turns the connection down as for a wrong path or another version of Playwright. */
async function refusing(): Promise<{ port: number; close(): void }> {
  const server = createServer((_request, response) => response.writeHead(400).end());
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { port: (server.address() as AddressInfo).port, close: () => server.close() };
}

describe.each([
  ['webkit', webkit, "Safari's engine"],
  ['chromium', chromium, 'Chromium'],
] as const)('%s', (browser, engine, name) => {
  it('plays on this computer, without a word about it, where no other one is named', async () => {
    expect(await openBrowser(browser, own, '')).toEqual({ browser: 'local', where: '' });
  });

  it('plays on the other computer, which reaches the page through this one only', async () => {
    const connect = vi.spyOn(engine, 'connect').mockResolvedValue('remote' as unknown as Browser);
    const opened = await openBrowser(browser, own, `ws://100.64.0.7:9323/${SECRET}`);
    expect(opened).toEqual({ browser: 'remote', where: `${name} on another computer; ` });
    expect(connect.mock.calls[0]![1]).toMatchObject({ exposeNetwork: '<loopback>' });
  });

  it('plays on this computer when the other one is off or refuses, says which, and never names the address', async () => {
    const off = await openBrowser(browser, own, `ws://127.0.0.1:1/${SECRET}`);
    /* An SSH tunnel to a computer whose server is off takes the connection, and then cuts it. */
    const tunnel = listen((line) => line.destroy());
    await new Promise<void>((done) => tunnel.listen(0, '127.0.0.1', done));
    const cut = await openBrowser(browser, own, `ws://127.0.0.1:${(tunnel.address() as AddressInfo).port}/${SECRET}`);
    tunnel.close();
    const server = await refusing();
    const refused = await openBrowser(browser, own, `ws://127.0.0.1:${server.port}/${SECRET}`);
    server.close();
    expect(off).toEqual({ browser: 'local', where: `${name} on this computer, as the other one did not answer; ` });
    expect(cut).toEqual(off);
    expect(refused).toEqual({ browser: 'local', where: `${name} on this computer, as the other one refused; ` });
  });
});
