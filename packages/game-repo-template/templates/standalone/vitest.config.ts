import { defineConfig } from 'vitest/config';

// The kit ships as TypeScript source, which Vitest transforms only when it is inlined.
export default defineConfig({ test: { server: { deps: { inline: ['ogm-shim-kit'] } } } });
