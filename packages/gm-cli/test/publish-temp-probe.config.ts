import { defineConfig } from 'vitest/config';

import config from '../vitest.config.js';

export default defineConfig({
  ...config,
  test: {
    ...config.test,
    include: ['test/publish-temp-*.fixture.ts'],
    // Teardown runs in reverse order, so the probe waits after ordinary global teardown.
    globalSetup: ['./test/publish-temp-probe-setup.ts', '../../scripts/test/temp-session.ts'],
  },
});
