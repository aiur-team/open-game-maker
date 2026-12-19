import type { GameManifest } from '@ogm/contracts/browser';
import { describe, expect, it } from 'vitest';

import { presetSet, withGameplay } from './presets';

const goblin: GameManifest['inputs'] = {
  actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button', use: 'button' },
  icons: { attack: 'attack', block: 'block', use: 'use' },
  controls: {
    gameplay: {
      layout: 'two-stick',
      stick: 'move',
      secondStick: 'aim',
      secondStickMode: 'floating',
      secondStickTap: 'attack',
      buttons: [
        { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap', position: 'mid-left' },
        {
          action: 'block',
          icon: 'block',
          label: 'Block',
          behavior: 'hold',
          position: 'bottom-center',
          dragStick: 'aim',
        },
      ],
    },
    menu: { layout: 'stick', stick: 'move', buttons: [] },
  },
};
const oneStick: GameManifest['inputs'] = { actions: { move: 'stick', jump: 'button' } };

describe('controller presets', () => {
  it('starts from the game’s own set, so opening the editor changes nothing', () => {
    expect(presetSet(goblin, 'game')).toBe(goblin.controls!.gameplay);
  });

  it('keeps the game’s buttons, words and hold behaviour in every preset, dropping only their old placement', () => {
    expect(presetSet(goblin, 'diamond')).toEqual({
      layout: 'stick',
      stick: 'move',
      buttonLayout: 'diamond',
      buttons: [
        { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
        { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
      ],
    });
    expect(presetSet(goblin, 'dpad')?.layout).toBe('dpad');
  });

  it('builds the aim combo: a floating second stick whose tap fires the first button', () => {
    expect(presetSet(goblin, 'aim')).toMatchObject({
      layout: 'two-stick',
      secondStick: 'aim',
      secondStickMode: 'floating',
      secondStickTap: 'attack',
      buttons: [{ action: 'block' }],
    });
  });

  it('offers no aim preset to a game with one stick, and no stick presets to a game without one', () => {
    expect(presetSet(oneStick, 'aim')).toBeUndefined();
    expect(presetSet({ actions: { jump: 'button' } }, 'stick')).toBeUndefined();
  });

  it('names undeclared buttons from their action with an icon, never a letter', () => {
    expect(presetSet(oneStick, 'stick')?.buttons).toEqual([
      { action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap' },
    ]);
  });

  it('replaces only gameplay, so the game’s other screens keep their sets', () => {
    const set = presetSet(goblin, 'stick')!;
    expect(withGameplay(goblin, set).controls).toEqual({ ...goblin.controls, gameplay: set });
  });

  it('keeps the game’s own aim tap even when it has no button of its own (Goblin Cellar swings)', () => {
    const tapOnly: GameManifest['inputs'] = {
      actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button' },
      controls: {
        gameplay: {
          layout: 'two-stick',
          stick: 'move',
          secondStick: 'aim',
          secondStickTap: 'attack',
          buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold' }],
        },
      },
    };
    expect(presetSet(tapOnly, 'aim')).toMatchObject({ secondStickTap: 'attack', buttons: [{ action: 'block' }] });
  });
});
