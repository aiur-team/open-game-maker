import { describe, expect, it } from 'vitest';

import { systemdSocketFd } from '../src/index.js';

describe('systemd socket activation', () => {
  it('maps only named descriptors passed to the current process', () => {
    const env = { LISTEN_PID: '42', LISTEN_FDS: '2', LISTEN_FDNAMES: 'internal:public' };
    expect(systemdSocketFd('internal', 42, env)).toBe(3);
    expect(systemdSocketFd('public', 42, env)).toBe(4);
    expect(systemdSocketFd('public', 99, env)).toBeUndefined();
    expect(systemdSocketFd('public', 42, { ...env, LISTEN_FDS: '1' })).toBeUndefined();
    expect(systemdSocketFd('public', 42, { ...env, LISTEN_FDS: 'bad' })).toBeUndefined();
    expect(systemdSocketFd('missing', 42, env)).toBeUndefined();
  });
});
