import type { ActionFrame, ActionValue } from '@ogm/contracts';
import { defaultInputMapping, KeyboardInput } from '@gm/sdk/input';
import { afterEach, describe, expect, it } from 'vitest';

import { GamepadPoller } from './gamepad.js';
import { TouchOverlay } from './overlay.js';

/* The `ActionFrame` stick contract (packages/contracts/src/input.ts): screen space, +x right, +y down. */
const UP = { x: 0, y: -1 };
const DOWN = { x: 0, y: 1 };

afterEach(() => document.body.replaceChildren());

function pointer(type: string, values: { pointerId: number; clientX: number; clientY: number }): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, values);
  return event;
}

function keyboard(code: string): ActionValue | undefined {
  const canvas = document.createElement('canvas');
  let actions: Record<string, ActionValue> = {};
  const input = new KeyboardInput(
    canvas,
    defaultInputMapping('iso').keyboard,
    (next) => (actions = next),
    () => {},
  );
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code }));
  input.dispose();
  return actions.move;
}

function overlay(layout: 'stick' | 'dpad'): { layer: HTMLElement; frames: ActionFrame[]; dispose(): void } {
  const layer = document.createElement('div');
  document.body.append(layer);
  const frames: ActionFrame[] = [];
  const touch = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: (frame) => frames.push(frame),
    touch: 'stick',
    coarsePointer: () => true,
    now: () => 10,
    inputs: {
      actions: { move: 'stick' },
      controls: { gameplay: { layout, stick: 'move', stickMode: 'fixed', buttons: [] } },
    },
  });
  return { layer, frames, dispose: () => touch.dispose() };
}

function stickDragged(dy: number): ActionValue | undefined {
  const { layer, frames, dispose } = overlay('stick');
  const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
  stick.setPointerCapture = () => {};
  stick.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 }));
  stick.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 100, clientY: 100 + dy }));
  dispose();
  return frames.at(-1)?.actions.move;
}

function dpadPressed(direction: 'up' | 'down'): ActionValue | undefined {
  const { layer, frames, dispose } = overlay('dpad');
  const button = layer.querySelector<HTMLElement>(`[data-direction="${direction}"]`)!;
  button.setPointerCapture = () => {};
  button.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
  dispose();
  return frames.at(-1)?.actions.move;
}

function gamepad(axes: number[], held: number[], binding: 'leftStick' | 'dpad'): ActionValue | undefined {
  /* A pad is claimed by a button press; A (0) is unbound here. */
  const buttons = [0, ...held];
  const pad = {
    id: 'pad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes,
    buttons: Array.from({ length: 16 }, (_, button) => ({
      pressed: buttons.includes(button),
      touched: buttons.includes(button),
      value: buttons.includes(button) ? 1 : 0,
    })),
    vibrationActuator: null,
  } as unknown as Gamepad;
  const frames: ActionFrame[] = [];
  const poller = new GamepadPoller({ getGamepads: () => [pad], now: () => 10 });
  poller.setMapping({ move: binding }, { move: 'stick' });
  poller.onFrame((frame) => frames.push(frame));
  poller.poll();
  return frames.at(-1)?.actions.move;
}

describe('move.y sign across devices', () => {
  it('gives the same vector for W, ArrowUp, the touch stick and d-pad pushed up, and a pad pushed up', () => {
    expect(keyboard('KeyW')).toEqual(UP);
    expect(keyboard('ArrowUp')).toEqual(UP);
    expect(stickDragged(-80)).toEqual(UP);
    expect(dpadPressed('up')).toEqual(UP);
    expect(gamepad([0, -1, 0, 0], [], 'leftStick')).toEqual(UP);
    expect(gamepad([0, 0, 0, 0], [12], 'dpad')).toEqual(UP);
  });

  it('gives the same vector for S, ArrowDown, the touch stick and d-pad pushed down, and a pad pushed down', () => {
    expect(keyboard('KeyS')).toEqual(DOWN);
    expect(keyboard('ArrowDown')).toEqual(DOWN);
    expect(stickDragged(80)).toEqual(DOWN);
    expect(dpadPressed('down')).toEqual(DOWN);
    expect(gamepad([0, 1, 0, 0], [], 'leftStick')).toEqual(DOWN);
    expect(gamepad([0, 0, 0, 0], [13], 'dpad')).toEqual(DOWN);
  });
});
