import { expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ dispose: vi.fn(), forceContextLoss: vi.fn() }));
vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    setPixelRatio() {}
    dispose = calls.dispose;
    forceContextLoss = calls.forceContextLoss;
  },
}));

import { AnimationStage } from './animation-stage';

it('releases a renderer without making its canvas unusable for the next preview', () => {
  const stage = new AnimationStage(document.createElement('canvas'));
  stage.dispose();
  expect(calls.dispose).toHaveBeenCalledOnce();
  expect(calls.forceContextLoss).not.toHaveBeenCalled();
});
