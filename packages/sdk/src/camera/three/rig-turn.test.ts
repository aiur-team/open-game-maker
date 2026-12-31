import type { ActionFrame } from '@ogm/contracts';
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';

import { createRig } from '../index.js';

const emptyFrame: ActionFrame = { playerIndex: 0, tick: 1, source: 'gamepad', actions: {} };

describe('camera rig movement turn', () => {
  it('keeps a straight push straight when the camera faces back along z', () => {
    // A fixed camera on the -z side turns by -PI: a straight-down push must not gain a sideways float like 1.2e-16,
    // which a game reading the sign takes as Right.
    const back = createRig('fixed', '3d', {
      three: { scene: new Scene(), fixedPose: { position: [0, 10, -10], target: [0, 0, 0] } },
    });
    const turn = (move: { x: number; y: number }) =>
      back.mapInput({ ...emptyFrame, actions: { move } }).actions.move as { x: number; y: number };
    expect(turn({ x: 0, y: 1 }).x).toBe(0);
    expect(turn({ x: 0, y: 1 }).y).toBeCloseTo(-1);
    expect(turn({ x: 1, y: 0 }).y).toBe(0);
    expect(turn({ x: 1, y: 0 }).x).toBeCloseTo(-1);
  });

  it('still turns a push at other angles', () => {
    const iso = createRig('iso', '3d', { three: { scene: new Scene() } });
    const move = iso.mapInput({ ...emptyFrame, actions: { move: { x: 0, y: -1 } } }).actions.move as {
      x: number;
      y: number;
    };
    expect(move.x).toBeCloseTo(-Math.SQRT1_2);
    expect(move.y).toBeCloseTo(-Math.SQRT1_2);
  });
});
