import { describe, expect, it } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { appControlRows, gameControlRows } from './game-control-rows';

type Inputs = GameManifest['inputs'];
const glyphLabels = (inputs: Inputs, modality: 'touch' | 'gamepad' | 'keyboard') =>
  Object.fromEntries(gameControlRows({ inputs, modality }).map((row) => [row.label, row.glyphs.map((g) => g.label)]));

describe('gameControlRows', () => {
  /* A pointer game declares no buttons; its menu must still list what the host's pointer overlay binds. */
  it('lists a pointer set with the bindings the host pointer overlay applies', () => {
    const inputs = {
      actions: { cursor: 'stick', click: 'button', alt: 'button', hold: 'button', scroll: 'axis' },
      controls: {
        gameplay: {
          layout: 'tap',
          kind: 'pointer',
          pointer: { position: 'cursor', primary: 'click', secondary: 'alt', drag: 'hold', zoom: 'scroll' },
          buttons: [],
        },
      },
    } as unknown as Inputs;
    expect(glyphLabels(inputs, 'gamepad')).toEqual({
      Move: ['Left stick or D-pad'],
      Click: ['Bottom button'],
      'Right-click': ['Left button'],
      Drag: ['Top button'],
      Zoom: ['L1 R1'],
    });
    expect(glyphLabels(inputs, 'keyboard')).toMatchObject({ Click: ['Enter', 'Space'], 'Right-click': ['KeyQ'] });
  });

  /* An imported game reads its own pad map; showing a different button would send players to a dead control. */
  it("shows an external game's own gamepad mapping and its Start pause", () => {
    const inputs = {
      actions: { move: 'stick', fire: 'button', menu: 'button' },
      externalGamepadMappings: { gameplay: { move: 'dpad', fire: 'rb' } },
      externalPauseAction: 'menu',
      controls: {
        gameplay: {
          layout: 'stick',
          stick: 'move',
          buttons: [
            { action: 'fire', icon: 'attack', label: 'Fire', behavior: 'tap' },
            { action: 'menu', icon: 'pause', label: 'Menu', behavior: 'tap' },
          ],
        },
      },
    } as unknown as Inputs;
    expect(glyphLabels(inputs, 'gamepad')).toEqual({ Move: ['D-pad'], Fire: ['R1'], Menu: ['Start'] });
    /* The host reads the D-pad with the left stick only for its own maps, never an external game's. */
    const stick = { ...inputs, externalGamepadMappings: { gameplay: { move: 'leftStick' } } } as unknown as Inputs;
    expect(glyphLabels(stick, 'gamepad').Move).toEqual(['Left stick']);
  });

  it('shows the controller buttons of the set a game asks for, not of the one for a sideways screen', () => {
    const button = (action: string) => ({ action, icon: 'use', label: action, behavior: 'tap' });
    const inputs = {
      actions: { jump: 'button', use: 'button' },
      controls: {
        gameplay: { layout: 'tap', buttons: [button('jump'), button('use')], landscape: 'low' },
        low: { layout: 'tap', buttons: [button('use')] },
      },
    } as unknown as Inputs;
    expect(glyphLabels(inputs, 'gamepad')).toEqual({ jump: ['Bottom button'], use: ['Left button'] });
  });

  it('lists an action without an on-screen button for a controller and a keyboard, not for touch', () => {
    const inputs = {
      actions: { move: 'stick', ok: 'button', yes: 'button', use: 'button' },
      controls: {
        gameplay: {
          layout: 'stick',
          stick: 'move',
          buttons: [{ action: 'ok', icon: 'confirm', label: 'OK', behavior: 'tap' }],
          padButtons: ['yes', 'use'],
        },
        menu: { layout: 'tap', buttons: [{ action: 'use', icon: 'confirm', label: 'Open', behavior: 'tap' }] },
      },
    } as unknown as Inputs;
    expect(glyphLabels(inputs, 'gamepad')).toMatchObject({ OK: ['Bottom button'], Yes: ['Left button'] });
    expect(Object.keys(glyphLabels(inputs, 'keyboard'))).toEqual(['Move', 'OK', 'Open', 'Yes']);
    expect(Object.keys(glyphLabels(inputs, 'touch'))).toEqual(['Move', 'OK', 'Open']);
  });

  it('lists every declared action when the game has no control sets', () => {
    const inputs = { actions: { move: 'stick', jump: 'button' } } as Inputs;
    const rows = gameControlRows({
      inputs,
      modality: 'keyboard',
      keyboardBindings: { KeyW: 'move.up', Space: 'jump' },
    });
    expect(rows.map(({ label, glyphs }) => [label, glyphs.map((g) => g.key)])).toEqual([
      ['Move', ['W']],
      ['Jump', ['Space']],
    ]);
  });
});

describe('appControlRows', () => {
  /* #5005: the app's own controller buttons, with the same glyphs the game rows use. */
  it('names the shoulders, the stick or D-pad, A and B', () => {
    expect(appControlRows().map((row) => [row.label, row.glyphs.map((glyph) => glyph.label)])).toEqual([
      ['Next area / previous area', ['L1 R1']],
      ['Move', ['Left stick or D-pad']],
      ['Choose', ['Bottom button']],
      ['Back', ['Right button']],
    ]);
  });
});
