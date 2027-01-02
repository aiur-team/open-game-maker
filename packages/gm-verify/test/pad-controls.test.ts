import { describe, expect, it } from 'vitest';
import { padControls } from '../app-capture/pad-controls.js';
import { planInputCheck } from '../src/qa/input-check.js';

const button = (action: string, more = {}) => ({ action, icon: 'use', label: action, behavior: 'tap', ...more });
const pad = (actions: object, set: object) => {
  const { sets, actions: kinds } = planInputCheck({ inputs: { actions, controls: { gameplay: set } } });
  return padControls(sets.gameplay, kinds);
};

describe('the controls of a game on a controller', () => {
  it('are where the app puts them: a stick, and a button at its place in the diamond', () => {
    const found = pad(
      { move: 'stick', jump: 'button', hit: 'button' },
      {
        ...{ layout: 'stick', stick: 'move', buttonLayout: 'diamond' },
        buttons: [button('jump', { slot: 'right' }), button('hit', { slot: 'bottom' })],
      },
    );
    expect(found.map(({ name }) => name)).toEqual([
      ...['right', 'down', 'left', 'up'].map((way) => `move.${way} (leftStick)`),
      'jump (east)',
      'hit (south)',
    ]);
    expect(found[0]).toMatchObject({ buttons: [], axes: [1, 0] });
    expect(found[4]).toMatchObject({ buttons: ['east'], axes: [] });
  });

  it('have the second stick on the right', () => {
    const found = pad(
      { move: 'stick', aim: 'stick' },
      { layout: 'two-stick', stick: 'move', secondStick: 'aim', buttons: [] },
    );
    expect(found.find(({ name }) => name === 'aim.up (rightStick)')).toMatchObject({ axes: [0, 0, 0, -1] });
  });
});
