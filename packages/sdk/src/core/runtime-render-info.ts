import type { GmTestHooks } from '@ogm/contracts';

export const zeroRenderInfo = (): ReturnType<GmTestHooks['renderInfo']> => ({
  calls: 0,
  triangles: 0,
  frameMs: 0,
  textureBytes: 0,
  backend: 'headless',
});
