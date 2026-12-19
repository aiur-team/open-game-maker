import { describe, expect, it } from 'vitest';

import { isFloating, remap, setControls, setFloating, setIcon, setTap } from './edits';
import type { ControlSet } from './presets';

const set: ControlSet = {
  layout: 'two-stick',
  stick: 'move',
  secondStick: 'aim',
  secondStickTap: 'attack',
  buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold' }],
};

describe('controller edits', () => {
  it('lists sticks before buttons with ids the stage finds in the host overlay', () => {
    expect(setControls(set).map(({ id, kind }) => [id, kind])).toEqual([
      ['stick:move', 'stick'],
      ['stick:aim', 'aim'],
      ['button:block', 'button'],
    ]);
    expect(setControls({ ...set, layout: 'dpad', secondStick: undefined })[0]).toMatchObject({ kind: 'dpad' });
  });

  it('remaps one control without touching the others', () => {
    const [, aim, block] = setControls(set);
    expect(remap(set, aim!, 'look')).toEqual({ ...set, secondStick: 'look' });
    expect(remap(set, block!, 'use').buttons).toEqual([{ ...set.buttons[0], action: 'use' }]);
  });

  it('floats the first stick by default and the second only when asked, as the host does', () => {
    expect(isFloating(set, 'stick')).toBe(true);
    expect(isFloating(set, 'aim')).toBe(false);
    const fixed = setFloating(setFloating(set, 'stick', false), 'aim', true);
    expect([fixed.stickMode, fixed.secondStickMode]).toEqual(['fixed', 'floating']);
  });

  it('sets a button icon and clears the aim tap', () => {
    expect(setIcon(set, 'block', 'roll').buttons[0]?.icon).toBe('roll');
    expect(setTap(set, undefined)).not.toHaveProperty('secondStickTap');
    expect(setTap(set, 'block').secondStickTap).toBe('block');
  });
});
