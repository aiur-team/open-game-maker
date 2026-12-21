import { expect, it } from 'vitest';
import { toolchainEnvironment } from '../src/index.js';

it('allows toolchain paths without copying service credentials or npm configuration', () => {
  expect(
    toolchainEnvironment({
      PATH: '/usr/bin',
      COREPACK_HOME: '/cache/corepack',
      XDG_CACHE_HOME: '/cache',
      GITHUB_TOKEN: 'secret',
      NODE_OPTIONS: '--require malicious',
      NPM_CONFIG_USERCONFIG: '/private/npmrc',
    }),
  ).toEqual({ PATH: '/usr/bin', COREPACK_HOME: '/cache/corepack', XDG_CACHE_HOME: '/cache' });
});
