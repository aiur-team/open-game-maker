import { describe, expect, it } from 'vitest';

import { bootReadyMs } from '../src/boot.js';

describe('bootReadyMs', () => {
  it('waits 20 s on a quiet host and stretches with load per core up to 2x', () => {
    expect(bootReadyMs(0, 16)).toBe(20_000);
    expect(bootReadyMs(16, 16)).toBe(20_000);
    expect(bootReadyMs(24, 16)).toBe(30_000);
    /* The og-local-ci host at load 84 on 16 cores, where Blobs signalled ready at about 30 s. */
    expect(bootReadyMs(84, 16)).toBe(40_000);
    expect(bootReadyMs(5, 0)).toBe(40_000);
  });
});
