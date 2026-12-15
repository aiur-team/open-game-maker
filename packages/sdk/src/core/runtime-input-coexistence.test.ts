import type { ActionFrame, GameInstance } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { STEP_MS } from './clock.js';
import { EventRing } from './events.js';
import type { SdkHostApi } from './host-api.js';
import { RuntimeImpl } from './runtime.js';

it('preserves raw host observers and opt-in injected pointer observers together', () => {
  const host = {
    settings: { onChange: () => () => undefined },
    dispatchInput: vi.fn(),
  } as unknown as SdkHostApi;
  const instance = { dispose: vi.fn() } as unknown as GameInstance<unknown, unknown>;
  const runtime = new RuntimeImpl(instance, host, 'draft', 'play', new EventRing(), () => undefined);
  const raw = vi.fn();
  const consumed = vi.fn();
  const hostFrame: ActionFrame = { playerIndex: 0, source: 'touch', tick: 1, actions: { go: true } };
  const injected: ActionFrame = { ...hostFrame, actions: { go: false } };
  runtime.onRawHostInput(raw);
  runtime.onHostInputConsumed(consumed, { includeInjected: true });
  runtime.acceptHostFrame(hostFrame);
  runtime.inject(injected);
  expect(raw).toHaveBeenCalledExactlyOnceWith(hostFrame);
  runtime.advance(STEP_MS, false);
  expect(consumed.mock.calls.map(([frames]) => frames)).toEqual([[hostFrame], [injected]]);
  expect(raw).toHaveBeenCalledOnce();
  runtime.clock.pause();
  runtime.acceptHostFrame(injected);
  expect(raw).toHaveBeenLastCalledWith(injected);
  runtime.dispose();
  runtime.acceptHostFrame(hostFrame);
  expect(raw).toHaveBeenCalledTimes(2);
});
