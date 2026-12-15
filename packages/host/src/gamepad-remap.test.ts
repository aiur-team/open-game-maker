import { expect, it, vi } from 'vitest';

import { GamepadPoller } from './index.js';
import { pad, padWithDpad } from './gamepad.fixture.js';

it.each([
  {
    from: 'leftStickY' as const,
    fromKind: 'axis' as const,
    to: 'leftStick' as const,
    toKind: 'stick' as const,
    neutral: { x: 0, y: 0 },
    active: { x: 0, y: -0.7 },
  },
  {
    from: 'leftStickX' as const,
    fromKind: 'axis' as const,
    to: 'leftStick' as const,
    toKind: 'stick' as const,
    neutral: { x: 0, y: 0 },
    active: { x: 0, y: -0.7 },
  },
  {
    from: 'leftStick' as const,
    fromKind: 'axis' as const,
    to: 'leftStick' as const,
    toKind: 'stick' as const,
    neutral: { x: 0, y: 0 },
    active: { x: 0, y: -0.7 },
  },
  {
    from: 'leftStick' as const,
    fromKind: 'stick' as const,
    to: 'leftStickY' as const,
    toKind: 'axis' as const,
    neutral: 0,
    active: -0.7,
  },
])(
  'waits for a device stick to return to neutral when player zero changes from $from ($fromKind) to $to ($toKind)',
  ({ from, fromKind, to, toKind, neutral, active }) => {
    const frames = vi.fn();
    let current = pad(3, [1], [0, -0.7, 0, 0]);
    const poller = new GamepadPoller({ getGamepads: () => [current] });
    poller.setExternalMapping({ before: from }, { before: fromKind });
    poller.onFrame(frames);
    poller.poll(10);
    poller.setExternalMapping({ after: to }, { after: toKind }, true);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ playerIndex: 0, actions: { after: neutral } }));
    current = pad(3, [1]);
    poller.poll(30);
    current = pad(3, [1], [0, -0.7, 0, 0]);
    poller.poll(40);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: active } }));
  },
);

it.each([
  { lastY: 0, transitionY: -0.7, expectedY: 0 },
  { lastY: -0.7, transitionY: 0, expectedY: -0.4 },
])('reads the physical stick at remap after last polling Y=$lastY', ({ lastY, transitionY, expectedY }) => {
  const frames = vi.fn();
  let current = pad(3, [1], [0, lastY, 0, 0]);
  const poller = new GamepadPoller({ getGamepads: () => [current] });
  poller.setExternalMapping({ before: 'leftStickY' }, { before: 'axis' });
  poller.onFrame(frames);
  poller.poll(10);

  current = pad(3, [1], [0, transitionY, 0, 0]);
  poller.setExternalMapping({ after: 'leftStick' }, { after: 'stick' }, true);
  current = pad(3, [1], [0, -0.4, 0, 0]);
  poller.poll(20);

  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: { x: 0, y: expectedY } } }));
});

it('keeps an external remap blocked while the same stick moves between axes without reaching neutral', () => {
  const frames = vi.fn();
  let current = pad(3, [1], [0.6, 0, 0, 0]);
  const poller = new GamepadPoller({ getGamepads: () => [current] });
  poller.setExternalMapping({ throttle: 'leftStick' }, { throttle: 'axis' });
  poller.onFrame(frames);
  poller.poll(10);
  poller.setExternalMapping({ aim: 'leftStick' }, { aim: 'stick' }, true);

  current = pad(3, [1], [0, 0.7, 0, 0]);
  poller.poll(20);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { aim: { x: 0, y: 0 } } }));

  current = pad(3, [1]);
  poller.poll(30);
  current = pad(3, [1], [0, 0.7, 0, 0]);
  poller.poll(40);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { aim: { x: 0, y: 0.7 } } }));
});

it.each([0, 1])('blocks an old D-pad hold from activating a direction binding (down = %i)', (down) => {
  let current = padWithDpad(1);
  const frames = vi.fn();
  const poller = new GamepadPoller({ getGamepads: () => [current], now: () => 10 });
  poller.setMapping({ move: 'dpad' }, { move: 'stick' });
  poller.onFrame(frames);
  poller.poll();
  current = padWithDpad(1, down);
  poller.poll(20);

  poller.setMapping({ confirm: 'up', back: 'down' }, { confirm: 'button', back: 'button' }, true);
  poller.poll(30);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false, back: false } }));

  current = padWithDpad(1, 1);
  poller.poll(35);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: false, back: down === 0 } }));
  current = padWithDpad(0);
  poller.poll(40);
  current = padWithDpad(1);
  poller.poll(50);
  expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: true, back: false } }));
});

it.each([
  {
    from: 'leftStickX' as const,
    to: 'leftStickY' as const,
    held: [0.6, 0, 0, 0],
    moved: [0.6, 0.7, 0, 0],
    other: [0, 0.7, 0, 0],
  },
  {
    from: 'rightStickY' as const,
    to: 'rightStickX' as const,
    held: [0, 0, 0, 0.6],
    moved: [0, 0, 0.7, 0.6],
    other: [0, 0, 0.7, 0],
  },
])(
  'waits for the whole stick to release before switching external axes $from to $to',
  ({ from, to, held, moved, other }) => {
    const frames = vi.fn();
    let current = pad(0, [1], held);
    const poller = new GamepadPoller({ getGamepads: () => [current] });
    poller.onFrame(frames);
    poller.setExternalMapping({ before: from }, { before: 'axis' });
    poller.poll(10);
    poller.setExternalMapping({ after: to }, { after: 'axis' }, true);

    current = pad(0, [1], moved);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: 0 } }));
    current = pad(0, [1], other);
    poller.poll(30);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: 0 } }));
    current = pad(0, [1]);
    poller.poll(40);
    current = pad(0, [1], other);
    poller.poll(50);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { after: 0.7 } }));
  },
);

it.each([false, true])(
  'keeps an unchanged external axis independent of the other axis during a button remap (contextChanged: %s)',
  (contextChanged) => {
    const frames = vi.fn();
    let current = pad(0, [1], [0, 0.7, 0, 0]);
    const poller = new GamepadPoller({ getGamepads: () => [current] });
    poller.onFrame(frames);
    poller.setExternalMapping({ aim: 'leftStickX', fire: 'south' }, { aim: 'axis', fire: 'button' });
    poller.poll(10);
    poller.setExternalMapping({ aim: 'leftStickX', fire: 'east' }, { aim: 'axis', fire: 'button' }, contextChanged);

    current = pad(0, [1], [0.6, 0.7, 0, 0]);
    poller.poll(20);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { aim: 0.6, fire: false } }));
  },
);
