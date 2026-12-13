import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The dedicated Node test:perf command runs this after building ogmrt.
    exclude: [...configDefaults.exclude, 'scripts/perf-gate.test.mjs'],
  },
});
