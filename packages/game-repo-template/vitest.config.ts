import { defineConfig } from 'vitest/config';

// `templates/standalone/tests/` is content for generated games, not a test of this package.
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
