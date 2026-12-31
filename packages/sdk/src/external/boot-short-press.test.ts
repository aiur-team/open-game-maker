import { expect, it, onTestFinished, vi } from 'vitest';

import { adapter, launch, message } from './boot-test-fixture.js';

it('leaves a short press down for the drawn frame it falls in, for an engine that looks once per frame', async () => {
  let tick!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    tick = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  onTestFinished(() => void vi.unstubAllGlobals());
  const { engine, action } = adapter();
  const runtime = await launch(engine);
  onTestFinished(() => runtime.dispose());
  // Eight drawn frames a second, so each runs several steps.
  let now = 0;
  const lookAfterFrame = () => {
    tick((now += 125));
    return action.mock.lastCall?.[0] ?? false;
  };
  lookAfterFrame();
  lookAfterFrame();
  for (let press = 0; press < 3; press++) {
    for (const go of [true, false])
      message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go, start: false } });
    expect(lookAfterFrame()).toBe(true);
    expect(lookAfterFrame()).toBe(false);
  }
});
