import type { ActionFrame, RigInputMapping } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { InputMerger, type InputBridge } from './merger.js';

const mapping: RigInputMapping = {
  keyboard: {
    KeyW: 'move.up',
    KeyA: 'move.left',
    KeyS: 'move.down',
    KeyD: 'move.right',
    Escape: 'host.pause',
  },
  touch: 'stick',
  gamepad: { move: 'leftStick' },
  pointerLock: false,
};

function setup() {
  let hostListener: ((frame: ActionFrame) => void) | undefined;
  const send = vi.fn();
  const bridge: InputBridge = {
    on: (_type, listener) => {
      hostListener = listener;
      return () => {
        hostListener = undefined;
      };
    },
    send,
  };
  const canvas = document.createElement('canvas');
  const merger = new InputMerger({ localPlayerIndex: 0, mapping, canvas, bridge, maxLocalPlayers: 2 });
  return { bridge, canvas, host: (frame: ActionFrame) => hostListener?.(frame), merger, send };
}

describe('pointer input merger', () => {
  it('consumes named relative host look once while retaining walk and mouse buttons', () => {
    const { host, merger } = setup();
    const base = { playerIndex: 0, source: 'pointer', tick: 0 } as const;
    const held = { walk: { x: 0, y: -1 }, attack: true, block: false };
    host({ ...base, relativeLook: 'camera', actions: { ...held, camera: { x: 7, y: -2 } } });
    host({ ...base, relativeLook: 'camera', actions: { ...held, camera: { x: 3, y: 1 } } });
    expect(merger.sample(1)[0]!.actions).toEqual({ ...held, camera: { x: 10, y: -1 } });
    expect(merger.sample(2)[0]!.actions).toEqual(held);
    host({ ...base, relativeLook: 'camera', actions: { ...held, camera: { x: 2, y: 0 } } });
    host({ ...base, cancelPending: true, actions: {} });
    expect(merger.sample(3)[0]!.actions).toEqual({});
    merger.dispose();
  });

  it('clears and holds secondary controllers without clearing their network input', () => {
    const { host, merger } = setup();
    host({ playerIndex: 1, tick: 0, source: 'gamepad', actions: { jump: true } });
    host({ playerIndex: 1, tick: 0, source: 'network', actions: { aim: true } });
    merger.setLocalInputHeld(true, true);
    host({ playerIndex: 1, tick: 0, source: 'gamepad', actions: { sprint: true } });
    host({
      playerIndex: 1,
      tick: 0,
      source: 'pointer',
      relativeLook: 'camera',
      actions: { camera: { x: 7, y: -2 }, attack: true },
    });
    expect(merger.sample(1)[1]!.actions).toEqual({ aim: true });
    merger.setLocalInputHeld(false);
    host({ playerIndex: 1, tick: 2, source: 'gamepad', actions: { jump: true } });
    expect(merger.sample(2)[1]!.actions).toEqual({ aim: true, jump: true });
  });
});
