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
  expect(opened).toEqual({ browser: 'remote', where: "; Safari's engine on 100.64.0.7" });
  expect(connect.mock.calls[0]![1]).toMatchObject({ exposeNetwork: '<loopback>' });
});

it('plays on this computer when the other one is off, and says so without the secret path', async () => {
  vi.mocked(launchWebkit).mockResolvedValue('local' as unknown as Browser);
  const { browser, where } = await openSafari(`ws://127.0.0.1:1/${SECRET}`);
  expect(browser).toBe('local');
  expect(where).toContain('127.0.0.1 did not answer');
  expect(where).not.toContain(SECRET);
});
