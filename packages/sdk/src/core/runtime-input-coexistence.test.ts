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

it.each([
  { case: 'a replay recorder in an online match', record: true, online: true, presses: 3 },
  { case: 'a replay recorder offline, where a replay must match', record: true, online: false, presses: 1 },
  { case: 'a game that reads host input itself', record: false, online: true, presses: 1 },
])('keeps quick pad presses apart with $case: $presses', ({ record, online, presses }) => {
  const dispatchInput = vi.fn();
  const host = { settings: { onChange: () => () => undefined }, dispatchInput } as unknown as SdkHostApi;
  const instance = { dispose: vi.fn() } as unknown as GameInstance<unknown, unknown>;
  const runtime = new RuntimeImpl(instance, host, 'draft', 'play', new EventRing(), () => undefined);
  runtime.attachInput({ mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: false } });
  if (online)
    runtime.installNet({
      mode: 'per-seat',
      stepLocally: true,
      net: {},
      canStep: () => true,
      whileHeld: () => undefined,
      beforeStep: () => undefined,
      afterStep: () => undefined,
      handleMessage: () => undefined,
      gate: () => undefined,
      render: () => undefined,
      dispose: () => undefined,
    } as unknown as Parameters<typeof runtime.installNet>[0]);
  if (record) runtime.recordHostInput(vi.fn());
  else runtime.onHostInputConsumed(vi.fn());
  // Three presses that arrive together, as after a wait for another seat.
  for (let i = 0; i < 3; i += 1)
    for (const rotate of [true, false])
      runtime.acceptHostFrame({ playerIndex: 0, source: 'gamepad', tick: 0, actions: { rotate } });
  for (let i = 0; i < 8; i += 1) runtime.advance(STEP_MS, false);
  const shown = dispatchInput.mock.calls.map(([frames]) => (frames as ActionFrame[])[0]?.actions.rotate === true);
  expect(shown.filter((on, i) => on && !shown[i - 1])).toHaveLength(presses);
  runtime.dispose();
});
