import type { CorePinBundle } from '../src/core-pin.js';

// The shape `assembleCorePin` returns, without packing anything: rendering is a pure function of it.
export const fakePin: CorePinBundle = {
  sha: 'a'.repeat(40),
  manifest: {
    name: 'standalone-game',
    scripts: { lint: 'eslint .' },
    dependencies: { '@gm/sdk': 'file:vendor/core/aaaaaaaaaaaa/gm-sdk.tgz' },
  },
  lock: "lockfileVersion: '9.0'\n",
  files: [{ path: 'vendor/core/aaaaaaaaaaaa/gm-sdk.tgz', content: new Uint8Array([1, 2, 3]) }],
  upstream: { path: 'upstream/engine.ts', content: '// engine\n' },
};
