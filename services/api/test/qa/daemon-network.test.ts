import { expect, it, vi } from 'vitest';
import { enableLoopback } from '../../src/qa/daemon-network.js';

it('brings up loopback with Debian iproute2 and fails closed when that fails', () => {
  const run = vi.fn().mockReturnValue({ status: 0, stdout: '<LOOPBACK>' });
  enableLoopback((path) => path === '/usr/sbin/ip', run);
  expect(run).toHaveBeenCalledWith('/usr/sbin/ip', ['link', 'set', 'lo', 'up'], { encoding: 'utf8' });
  const alreadyUp = vi.fn().mockReturnValue({ status: 0, stdout: '<LOOPBACK,UP,LOWER_UP>' });
  enableLoopback(() => true, alreadyUp);
  expect(alreadyUp).toHaveBeenCalledOnce();
  expect(() => enableLoopback(() => false, run)).toThrow('qa_daemon_loopback_failed');
  expect(() =>
    enableLoopback(
      () => true,
      () => ({ status: 1 }),
    ),
  ).toThrow('qa_daemon_loopback_failed');
});
