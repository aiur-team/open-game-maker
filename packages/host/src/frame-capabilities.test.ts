import { describe, expect, it } from 'vitest';

import { frameCapabilities } from './frame-pointer.js';

describe('frameCapabilities', () => {
  it('advertises textEntry.touch alongside host.textEntry', () => {
    const capabilities = frameCapabilities([]);
    expect(capabilities).toContain('host.textEntry');
    expect(capabilities).toContain('textEntry.touch');
  });
});
