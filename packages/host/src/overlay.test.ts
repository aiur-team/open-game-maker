import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/game';

import { actionIcon, actionLabel, TouchOverlay } from './overlay.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

function pointer(type: string, values: { pointerId: number; clientX: number; clientY: number }): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, values);
  return event;
}

describe('TouchOverlay', () => {
  it('turns a double down tap into a declared hard drop and clears the gesture on layout changes', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    let time = 100;
    const overlay = new TouchOverlay({
      layer,
      playerIndex: 0,
      onFrame,
      touch: 'stick',
      coarsePointer: () => true,
      now: () => time,
      inputs: {
        actions: { softDrop: 'button', hardDrop: 'button' },
        icons: { softDrop: 'action', hardDrop: 'action' },
      },
    });
    const down = layer.querySelector<HTMLButtonElement>('[data-action="softDrop"]')!;
    const tap = (type: string) => down.dispatchEvent(pointer(type, { pointerId: 1, clientX: 0, clientY: 0 }));
    tap('pointerdown');
    tap('pointerup');
    time += 200;
    tap('pointerdown');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { softDrop: true, hardDrop: true } }));
    const hard = layer.querySelector<HTMLButtonElement>('[data-action="hardDrop"]')!;
    hard.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 0, clientY: 0 }));
    tap('pointerup');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { softDrop: false, hardDrop: true } }));
    hard.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 0, clientY: 0 }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: { softDrop: false, hardDrop: false } }),
    );
    time += 400;
    tap('pointerdown');
    tap('pointerup');
    overlay.setLayout('none');
    overlay.setLayout('gameplay');
    time += 100;
    tap('pointerdown');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { softDrop: true, hardDrop: false } }));
    overlay.dispose();
  });
  it('honors a named down icon when deriving the double-tap shortcut', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    let time = 100;
    const overlay = new TouchOverlay({
      layer,
      playerIndex: 0,
      onFrame,
      touch: 'stick',
      coarsePointer: () => true,
      now: () => time,
      inputs: {
        actions: { descend: 'button', plunge: 'button' },
        icons: { plunge: 'hard-drop' },
        controls: {
          gameplay: { layout: 'tap', buttons: [{ action: 'descend', icon: 'down', label: 'Down', behavior: 'hold' }] },
        },
      },
    });
    const down = layer.querySelector<HTMLButtonElement>('[data-action="descend"]')!;
    expect(down.querySelector('[data-icon="down"]')).not.toBeNull();
    const tap = (type: string) => down.dispatchEvent(pointer(type, { pointerId: 1, clientX: 0, clientY: 0 }));
    tap('pointerdown');
    tap('pointerup');
    time += 200;
    tap('pointerdown');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { descend: true, plunge: true } }));
    overlay.dispose();
  });

  it('drops a quick tap meant for the button a finger had just used there before the set changed (#4927)', () => {
    const layer = document.createElement('div');
    document.body.append(layer);
    const onFrame = vi.fn();
    let time = 1_000;
    const button = (action: string, icon: string) => ({ action, icon, label: action, behavior: 'tap' as const });
    const overlay = new TouchOverlay({
      layer,
      playerIndex: 0,
      onFrame,
      touch: 'stick',
      coarsePointer: () => true,
      now: () => time,
      inputs: {
        actions: { move: 'stick', attack: 'button', back: 'button' },
        controls: {
          gameplay: { layout: 'stick', stick: 'move', buttons: [button('attack', 'attack')] },
          menu: { layout: 'stick', stick: 'move', buttons: [button('back', 'back')] },
        },
      } as GameManifest['inputs'],
    });
    /* jsdom lays nothing out: every button stands on the same 60px square. */
    const square = { left: 300, right: 360, top: 700, bottom: 760, width: 60, height: 60 } as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(square);
    const press = (at: number) => {
      time = at;
      const back = layer.querySelector<HTMLButtonElement>('[data-action="back"]')!;
      back.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 330, clientY: 730 }));
      back.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 330, clientY: 730 }));
    };
    const backPressed = () => onFrame.mock.calls.some(([frame]) => frame.actions.back === true);
    /* Nobody touched Attack: Back works at once. */
    overlay.setLayout('menu');
    press(1_100);
    expect(backPressed()).toBe(true);
    /* Attack tapped just before the change: a tap there right after was meant for Attack. */
    overlay.setLayout('gameplay');
    onFrame.mockClear();
    time = 2_000;
    const attack = layer.querySelector<HTMLButtonElement>('[data-action="attack"]')!;
    attack.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 330, clientY: 730 }));
    attack.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 330, clientY: 730 }));
    time = 2_200;
    overlay.setLayout('menu');
    press(2_400);
    expect(backPressed()).toBe(false);
    press(2_800);
    expect(backPressed()).toBe(true);
    overlay.dispose();
  });

  it('renders declared gameplay pairs and restores menu controls', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      playerIndex: 0,
      onFrame,
      touch: 'stick',
      coarsePointer: () => true,
      inputs: {
        actions: {
          move: 'stick',
          confirm: 'button',
          back: 'button',
          left: 'button',
          right: 'button',
          softDrop: 'button',
          rotateCW: 'button',
        },
        touchGroups: { left: ['left', 'right'], right: ['softDrop', 'rotateCW'] },
      },
    });
    expect([...layer.querySelectorAll('button')].map((button) => button.dataset.action)).toEqual([
      'left',
      'right',
      'softDrop',
      'rotateCW',
    ]);
    expect(layer.querySelector('[data-stick]')).toBeNull();
    layer
      .querySelector<HTMLButtonElement>('[data-action="left"]')!
      .dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { left: true } }));
    overlay.setLayout('menu');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { left: false } }));
    expect(layer.querySelector('[data-stick="move"]')).not.toBeNull();
    overlay.setLayout('gameplay');
    expect(layer.querySelectorAll('button')).toHaveLength(4);
    overlay.dispose();
  });

  it('lines up a sided menu set at both edges with its own icons and restores the sided gameplay set', () => {
    /* Blobs' menu: left/right steer on the left edge, back/confirm on the right, nothing over the centred Play button. */
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      playerIndex: 0,
      onFrame,
      touch: 'stick',
      coarsePointer: () => true,
      inputs: {
        actions: {
          move: 'stick',
          left: 'button',
          right: 'button',
          back: 'button',
          confirm: 'button',
          softDrop: 'button',
        },
        icons: { back: 'rotate-ccw', confirm: 'rotate-cw' },
        controls: {
          gameplay: {
            layout: 'tap',
            buttons: [
              { action: 'left', icon: 'left', label: 'Left', behavior: 'hold', side: 'left' },
              { action: 'softDrop', icon: 'down', label: 'Drop', behavior: 'hold', side: 'right' },
            ],
          },
          menu: {
            layout: 'tap',
            buttons: [
              { action: 'left', icon: 'left', label: 'Left', behavior: 'tap', side: 'left' },
              { action: 'right', icon: 'right', label: 'Right', behavior: 'tap', side: 'left' },
              { action: 'back', icon: 'back', label: 'Back', behavior: 'tap', side: 'right' },
              { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap', side: 'right' },
            ],
          },
        },
      },
    });
    overlay.setLayout('menu');
    const placed = [...layer.querySelectorAll<HTMLButtonElement>('button')].map((button) => [
      button.dataset.action,
      button.dataset.side,
      button.style.left,
      button.style.right,
      button.querySelector<HTMLElement>('[data-icon]')!.dataset.icon,
    ]);
    expect(placed).toEqual([
      ['left', 'left', 'calc(6px + 0 * (var(--ogm-pair) + 6px))', 'auto', 'left'],
      ['right', 'left', 'calc(6px + 1 * (var(--ogm-pair) + 6px))', 'auto', 'right'],
      ['back', 'right', 'auto', 'calc(6px + 1 * (var(--ogm-pair) + 6px))', 'back'],
      ['confirm', 'right', 'auto', 'calc(6px + 0 * (var(--ogm-pair) + 6px))', 'confirm'],
    ]);
    expect(layer.querySelector('[data-stick]')).toBeNull();
    layer
      .querySelector<HTMLButtonElement>('[data-action="confirm"]')!
      .dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { confirm: true } }));
    overlay.setLayout('gameplay');
    expect([...layer.querySelectorAll('button')].map((button) => [button.dataset.action, button.dataset.side])).toEqual(
      [
        ['left', 'left'],
        ['softDrop', 'right'],
      ],
    );
    overlay.dispose();
  });

  it('uses named layouts when both named controls and legacy touch groups are declared', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick', left: 'button', right: 'button', jump: 'button' },
        touchGroups: { left: ['left', 'right'], right: [] },
        controls: {
          gameplay: {
            layout: 'dpad',
            stick: 'move',
            buttons: [{ action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap' }],
          },
        },
      },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    expect(layer.querySelector('[data-dpad]')).not.toBeNull();
    expect(layer.querySelector('[data-action="jump"]')).not.toBeNull();
    expect(layer.querySelector('[data-action="left"]')).toBeNull();
    overlay.dispose();
  });

  it('renders a pass-through stick and accessible button targets', () => {
    const layer = document.createElement('div');
    document.body.append(layer);
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick', jump: 'button', use: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    const jump = layer.querySelector<HTMLElement>('[data-action="jump"]')!;
    const use = layer.querySelector<HTMLElement>('[data-action="use"]')!;
    expect(layer.style.pointerEvents).toBe('none');
    expect(layer.querySelector('[data-stick="move"]')).not.toBeNull();
    expect(jump.style.backgroundColor).toBe('rgba(0, 0, 0, 0.35)');
    expect(layer.querySelector<HTMLElement>('[data-stick="move"]')!.style.backgroundColor).toBe('rgba(0, 0, 0, 0.35)');
    /* No control set: both sit in the default diamond at one size, above the 44px floor (#3401). */
    expect([jump.style.width, use.style.width]).toEqual(['52px', '52px']);
    overlay.dispose();
  });

  it('emits normalized stick movement and reset frames', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
      now: () => 10,
    });
    const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
    stick.setPointerCapture = vi.fn();
    stick.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 }));
    stick.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 40, clientY: 10 }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: 'touch', actions: { move: { x: 0.6, y: 0 } } }),
    );
    stick.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 40, clientY: 10 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));
    overlay.dispose();
  });

  it('requires a fresh touch on a fixed stick after leaving gameplay', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick' },
        controls: { gameplay: { layout: 'stick', stick: 'move', stickMode: 'fixed', buttons: [] } },
      },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    try {
      const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
      stick.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 }));
      stick.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 40, clientY: 10 }));
      expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0.6, y: 0 } } }));

      overlay.setEnabled(false);
      expect(onFrame).toHaveBeenLastCalledWith(
        expect.objectContaining({ cancelPending: true, actions: { move: { x: 0, y: 0 } } }),
      );
      overlay.setEnabled(true);
      onFrame.mockClear();
      stick.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 50, clientY: 10 }));
      expect(onFrame).not.toHaveBeenCalled();

      stick.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 50, clientY: 10 }));
      stick.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 10, clientY: 10 }));
      stick.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 30, clientY: 10 }));
      expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0.4, y: 0 } } }));
    } finally {
      overlay.dispose();
    }
  });

  it('hides for two seconds after keyboard input', () => {
    vi.useFakeTimers();
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { jump: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
      now: () => Date.now(),
    });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(layer.hidden).toBe(true);
    vi.advanceTimersByTime(2_001);
    expect(layer.hidden).toBe(false);
    overlay.dispose();
  });

  it('neutralizes active touch input while another input source is active', () => {
    vi.useFakeTimers();
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { jump: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
      now: () => Date.now(),
    });
    const jump = layer.querySelector<HTMLButtonElement>('[data-action="jump"]')!;
    jump.setPointerCapture = vi.fn();
    jump.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false } }));
    const callsAfterReset = onFrame.mock.calls.length;

    vi.advanceTimersByTime(251);

    expect(onFrame).toHaveBeenCalledTimes(callsAfterReset);
    overlay.dispose();
  });

  it('continues button input when pointer capture is unavailable', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { jump: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    const jump = layer.querySelector<HTMLButtonElement>('[data-action="jump"]')!;
    jump.setPointerCapture = vi.fn(() => {
      throw new DOMException('not active', 'InvalidStateError');
    });

    jump.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));

    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
    overlay.dispose();
  });

  it('leaves tap-mode games without host controls', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { jump: 'button' } },
      touch: 'tap',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    expect(layer.childElementCount).toBe(0);
    overlay.dispose();
  });

  // Kevin's iPad (#640): Blobs showed `rotateCCW` and `softDrop` as text on circles piled over each other.
  it('draws an icon on every button and keeps action ids out of the drawn text', () => {
    const layer = document.createElement('div');
    const actions = { move: 'stick', rotateCCW: 'button', soft_drop: 'button', hardDrop: 'button' } as const;
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    const buttons = [...layer.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      const icon = button.querySelector('[aria-hidden="true"]');
      expect(icon?.querySelector('svg')).not.toBeNull();
      expect(button.textContent).toBe('');
    }
    for (const action of Object.keys(actions)) expect(layer.textContent).not.toContain(action);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Rotate CCW',
      'Soft drop',
      'Hard drop',
    ]);
    expect(layer.querySelector('[data-stick="move"]')?.getAttribute('aria-label')).toBe('Move');
    overlay.dispose();
  });

  /* A thumb still on a button when the game swaps to its menu must not keep that action held underneath it. */
  it('releases a held control when the game changes layout', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { attack: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    layer.querySelector('button')!.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { attack: true } }));
    overlay.setLayout('none');
    expect(layer.hidden).toBe(true);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { attack: false } }));
    overlay.dispose();
  });

  it('ignores a thumb still dragging a stick the game just hid', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick', look: 'stick' } },
      touch: 'two-stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    const look = layer.querySelector<HTMLElement>('[data-stick="look"]')!;
    look.setPointerCapture = vi.fn();
    look.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 }));
    overlay.setLayout('menu');
    expect(layer.querySelector<HTMLElement>('[data-stick="look"]')!.style.visibility).toBe('hidden');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { look: { x: 0, y: 0 } } }));
    const frames = onFrame.mock.calls.length;
    look.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 40, clientY: 10 }));
    expect(onFrame).toHaveBeenCalledTimes(frames);
    overlay.dispose();
  });

  it('turns action ids into words a player would say', () => {
    expect(actionLabel('rotateCCW')).toBe('Rotate CCW');
    expect(actionLabel('softDrop')).toBe('Soft drop');
    expect(actionLabel('jump')).toBe('Jump');
    expect(actionLabel('fire-2')).toBe('Fire 2');
  });

  // Identical marks would leave a player guessing which circle rotates and which drops.
  it('gives each of a falling-block game’s actions its own icon', () => {
    const actions = ['rotateCCW', 'rotateCW', 'softDrop', 'hardDrop', 'hold'];
    expect(actions.map((action) => actionIcon(action))).toEqual([
      'rotate-ccw',
      'rotate-cw',
      'down',
      'hard-drop',
      'swap',
    ]);
  });

  it('picks a fighting icon for each Dusk Helm button and a neutral one for an unknown action', () => {
    const actions = ['attack', 'block', 'charge', 'use', 'roll', 'map', 'inventory', 'confirm', 'back'];
    expect(actions.map((action) => actionIcon(action))).toEqual([
      'attack',
      'block',
      'heavy-attack',
      'use',
      'roll',
      'map',
      'inventory',
      'confirm',
      'back',
    ]);
    expect(actionIcon('interact')).toBe('use');
    expect(actionIcon('zorp')).toBe('action');
  });

  it.each([
    ['fire', 'cast'],
    ['shoot', 'cast'],
    ['heavyAttack', 'heavy-attack'],
    ['dodge', 'roll'],
    ['heal', 'potion'],
    ['jump', 'jump'],
    ['moveLeft', 'left'],
    ['moveRight', 'right'],
    ['pause', 'pause'],
    ['cancel', 'back'],
    ['counterattack', 'attack'],
    ['returnHome', 'back'],
  ] as const)('guesses the %s button as the %s icon', (action, icon) => {
    expect(actionIcon(action)).toBe(icon);
  });

  it('ignores inherited object keys when a game declares icons', () => {
    expect(actionIcon('constructor', { attack: 'attack' })).toBe('action');
  });

  it('draws the declared icon over the name guess, with no letter on any button', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick', attack: 'button', charge: 'button', zorp: 'button', x: 'button' },
        icons: { charge: 'cast', x: 'potion' },
      },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    const buttons = [...layer.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.map((button) => button.querySelector<HTMLElement>('[data-icon]')!.dataset.icon)).toEqual([
      'attack',
      'cast',
      'action',
      'potion',
    ]);
    for (const button of buttons) {
      expect(button.textContent).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
    }
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Attack', 'Charge', 'Zorp', 'X']);
    overlay.dispose();
  });

  /* Kevin (#1542): the stick anchors wherever the thumb first lands in the lower-left, so there is no centre to hit. */
  it('re-centres a floating stick under a thumb anywhere in its zone and steers from that point', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick', attack: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
    const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
    /* The stick rests at 24..124 x 356..456 on a 320x480 screen. */
    stick.getBoundingClientRect = () => ({ left: 24, top: 356, width: 100, height: 100 }) as DOMRect;
    zone.setPointerCapture = vi.fn();
    expect(zone.style.left).toBe('0px');
    expect(zone.style.bottom).toBe('0px');
    expect(zone.style.width).toBe('50%');
    expect(zone.style.height).toBe('50%');
    expect(stick.style.opacity).toBe('0.2');

    zone.dispatchEvent(pointer('pointerdown', { pointerId: 3, clientX: 130, clientY: 300 }));
    expect(stick.style.translate).toBe('56px -106px');
    expect(stick.style.opacity).toBe('1');
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));
    zone.dispatchEvent(pointer('pointermove', { pointerId: 3, clientX: 130, clientY: 275 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: -0.5 } } }));

    zone.dispatchEvent(pointer('pointerup', { pointerId: 3, clientX: 130, clientY: 275 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: 0 } } }));
    expect(stick.style.translate).toBe('');
    expect(stick.style.opacity).toBe('0.2');

    zone.dispatchEvent(pointer('pointerdown', { pointerId: 4, clientX: 60, clientY: 420 }));
    zone.dispatchEvent(pointer('lostpointercapture', { pointerId: 4, clientX: 60, clientY: 420 }));
    expect(stick.style.translate).toBe('');
    expect(stick.style.opacity).toBe('0.2');
    overlay.dispose();
  });

  it('keeps the first thumb in charge of a floating stick when a second finger lands in the zone', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
    zone.setPointerCapture = vi.fn();
    zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 100, clientY: 400 }));
    zone.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 40, clientY: 300 }));
    zone.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 40, clientY: 300 }));
    zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 125, clientY: 400 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0.5, y: 0 } } }));
    overlay.dispose();
  });

  it('frees a held floating stick when keyboard input takes over, so the next touch steers again', () => {
    vi.useFakeTimers();
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
      now: () => Date.now(),
    });
    const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
    const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
    zone.setPointerCapture = vi.fn();
    zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 100, clientY: 400 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(stick.style.opacity).toBe('0.2');
    vi.advanceTimersByTime(2_001);
    zone.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 60, clientY: 400 }));
    zone.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 60, clientY: 375 }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: { x: 0, y: -0.5 } } }));
    overlay.dispose();
  });

  it('drops the zone on a menu even when the game declares no control sets', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick', attack: 'button' } },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    expect(layer.querySelector('[data-ogm-stick-zone]')).not.toBeNull();
    overlay.setLayout('menu');
    expect(layer.querySelector('[data-ogm-stick-zone]')).toBeNull();
    expect(layer.querySelector<HTMLElement>('[data-stick="move"]')!.style.opacity).toBe('');
    overlay.setLayout('gameplay');
    expect(layer.querySelectorAll('[data-ogm-stick-zone]')).toHaveLength(1);
    overlay.dispose();
  });

  it('keeps the zone under every control so a button in it takes the touch, and mirrors it for left hands', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: { actions: { move: 'stick', look: 'stick', attack: 'button' } },
      touch: 'two-stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    expect(layer.firstElementChild?.getAttribute('data-ogm-stick-zone')).toBe('move');
    /* Only the movement stick floats; the second stick keeps its place. */
    expect(layer.querySelectorAll('[data-ogm-stick-zone]')).toHaveLength(1);
    expect(layer.querySelector<HTMLElement>('[data-stick="look"]')!.style.opacity).toBe('');
    overlay.setTouchSide('left');
    const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
    expect(zone.style.right).toBe('0px');
    expect(zone.style.left).toBe('auto');
    overlay.dispose();
  });

  it('honours a declared fixed stick, a narrowed zone and a menu that needs its corner', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick', attack: 'button' },
        controls: {
          gameplay: { layout: 'stick', stick: 'move', stickZone: { width: 0.3, height: 0.4 }, buttons: [] },
          map: { layout: 'stick', stick: 'move', stickMode: 'fixed', buttons: [] },
          menu: { layout: 'stick', stick: 'move', buttons: [] },
        },
      },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
    expect([zone.style.width, zone.style.height]).toEqual(['30%', '40%']);
    for (const layout of ['map', 'menu']) {
      overlay.setLayout(layout);
      expect(layer.querySelector('[data-ogm-stick-zone]')).toBeNull();
      expect(layer.querySelector<HTMLElement>('[data-stick="move"]')!.style.opacity).toBe('');
    }
    overlay.dispose();
  });

  /* Kevin (#1531/#1590): lower-right touch anchors a roomy sword control; tap attacks, drag aims, a new touch re-anchors. */
  describe('floating aim stick', () => {
    const aimInputs: GameManifest['inputs'] = {
      actions: { move: 'stick', aim: 'stick', attack: 'button' },
      controls: {
        gameplay: {
          layout: 'two-stick',
          stick: 'move',
          secondStick: 'aim',
          secondStickMode: 'floating',
          secondStickTap: 'attack',
          buttons: [],
        },
      },
    };
    function setup() {
      vi.useFakeTimers();
      const layer = document.createElement('div');
      const onFrame = vi.fn();
      const overlay = new TouchOverlay({
        layer,
        inputs: aimInputs,
        touch: 'two-stick',
        playerIndex: 0,
        onFrame,
        coarsePointer: () => true,
        now: () => Date.now(),
      });
      const aim = layer.querySelector<HTMLElement>('[data-stick="aim"]')!;
      const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="aim"]')!;
      const moveZone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
      /* On a 320x480 screen the aim stick rests at 196..296 x 356..456. */
      aim.getBoundingClientRect = () => ({ left: 196, top: 356, width: 100, height: 100 }) as DOMRect;
      layer.querySelector<HTMLElement>('[data-stick="move"]')!.getBoundingClientRect = () =>
        ({ left: 24, top: 356, width: 100, height: 100 }) as DOMRect;
      zone.setPointerCapture = vi.fn();
      moveZone.setPointerCapture = vi.fn();
      const last = () => onFrame.mock.lastCall![0].actions as Record<string, unknown>;
      return { layer, overlay, aim, zone, moveZone, onFrame, last };
    }

    it('anchors in the lower-right zone, near-invisible at rest, and re-anchors on each new touch', () => {
      const { overlay, aim, zone } = setup();
      expect([zone.style.right, zone.style.bottom, zone.style.width, zone.style.height]).toEqual([
        '0px',
        '0px',
        '50%',
        '50%',
      ]);
      expect(aim.style.opacity).toBe('0.2');
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 200, clientY: 300 }));
      expect(aim.style.translate).toBe('-46px -106px');
      expect(aim.style.opacity).toBe('1');
      zone.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 200, clientY: 300 }));
      /* A touch well away from where it sits re-anchors at once. */
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 280, clientY: 440 }));
      expect(aim.style.translate).toBe('34px 34px');
      overlay.dispose();
    });

    /* Kevin (#1531 r3): "a debounce to avoid the button teleporting out from under me". */
    it('stays under the thumb after a release, so the next tap lands on it, then goes back to rest', () => {
      const { overlay, aim, zone } = setup();
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 200, clientY: 300 }));
      zone.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 200, clientY: 300 }));
      expect([aim.style.translate, aim.style.opacity]).toEqual(['-46px -106px', '0.6']);
      vi.advanceTimersByTime(1000);
      /* A thumb landing a little off the last spot keeps the control where it is. */
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 240, clientY: 330 }));
      expect([aim.style.translate, aim.style.opacity]).toEqual(['-46px -106px', '1']);
      zone.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 240, clientY: 330 }));
      vi.advanceTimersByTime(1499);
      expect(aim.style.translate).toBe('-46px -106px');
      vi.advanceTimersByTime(1);
      expect([aim.style.translate, aim.style.opacity]).toEqual(['', '0.2']);
      /* Once at rest, the next touch anchors fresh under the thumb. */
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 3, clientX: 240, clientY: 330 }));
      expect(aim.style.translate).toBe('-6px -76px');
      overlay.dispose();
    });

    it('shows the tap action icon on the stick and ignores a tap wobble until the thumb really drags', () => {
      const { overlay, aim, zone, last } = setup();
      expect(aim.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('attack');
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 250, clientY: 400 }));
      zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 258, clientY: 400 }));
      expect(last()).toMatchObject({ aim: { x: 0, y: 0 } });
      zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 275, clientY: 400 }));
      expect(last()).toMatchObject({ aim: { x: 0.5, y: 0 } });
      overlay.dispose();
    });

    it('fires the tap action on a quick tap and holds it long enough for a game tick to see', () => {
      const { overlay, zone, last } = setup();
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 250, clientY: 400 }));
      vi.advanceTimersByTime(120);
      zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 255, clientY: 403 }));
      zone.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 255, clientY: 403 }));
      expect(last()).toMatchObject({ attack: true, aim: { x: 0, y: 0 } });
      vi.advanceTimersByTime(99);
      expect(last()).toMatchObject({ attack: true });
      vi.advanceTimersByTime(1);
      expect(last()).toMatchObject({ attack: false });
      overlay.dispose();
    });

    it('aims on a drag without attacking, even when the drag outlasts a tap', () => {
      const { overlay, zone, onFrame, last } = setup();
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 250, clientY: 400 }));
      zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 275, clientY: 400 }));
      expect(last()).toMatchObject({ aim: { x: 0.5, y: 0 } });
      vi.advanceTimersByTime(400);
      /* Back near the anchor before release: travel, not the end point, decides it was an aim. */
      zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 251, clientY: 400 }));
      zone.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 251, clientY: 400 }));
      vi.advanceTimersByTime(500);
      /* A flick whose whole travel arrives on the pointerup aims, not attacks. */
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 3, clientX: 250, clientY: 400 }));
      zone.dispatchEvent(pointer('pointerup', { pointerId: 3, clientX: 290, clientY: 400 }));
      vi.advanceTimersByTime(500);
      expect(onFrame.mock.calls.some(([frame]) => frame.actions.attack === true)).toBe(false);
      overlay.dispose();
    });

    /* #1665: holding the sword control still charges a spin, so a still press past a tap holds attack until it lifts. */
    it('holds the tap action while a still press stays down, and lets go when the thumb lifts', () => {
      const { overlay, zone, last } = setup();
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 250, clientY: 400 }));
      vi.advanceTimersByTime(249);
      expect(last().attack).not.toBe(true);
      vi.advanceTimersByTime(1);
      expect(last()).toMatchObject({ attack: true, aim: { x: 0, y: 0 } });
      /* A wobble under the thumb keeps the hold. */
      zone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 255, clientY: 403 }));
      vi.advanceTimersByTime(600);
      expect(last()).toMatchObject({ attack: true });
      zone.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 255, clientY: 403 }));
      expect(last()).toMatchObject({ attack: false });
      /* No tap pulse follows a hold. */
      vi.advanceTimersByTime(100);
      expect(last()).toMatchObject({ attack: false });
      overlay.dispose();
    });

    it('moves and aims at once with two thumbs, each stick keeping its own', () => {
      const { overlay, zone, moveZone, last } = setup();
      moveZone.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 60, clientY: 400 }));
      zone.dispatchEvent(pointer('pointerdown', { pointerId: 2, clientX: 250, clientY: 400 }));
      moveZone.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 60, clientY: 375 }));
      zone.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 225, clientY: 400 }));
      expect(last()).toMatchObject({ move: { x: 0, y: -0.5 }, aim: { x: -0.5, y: 0 } });
      zone.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 225, clientY: 400 }));
      expect(last()).toMatchObject({ move: { x: 0, y: -0.5 }, aim: { x: 0, y: 0 } });
      expect(last().attack).toBeFalsy();
      overlay.dispose();
    });

    it('keeps the second stick fixed and tap-free unless the game opts in', () => {
      const layer = document.createElement('div');
      const overlay = new TouchOverlay({
        layer,
        inputs: {
          ...aimInputs,
          controls: {
            gameplay: {
              layout: 'two-stick',
              stick: 'move',
              secondStick: 'aim',
              secondStickTap: 'attack',
              buttons: [],
            },
          },
        },
        touch: 'two-stick',
        playerIndex: 0,
        onFrame: vi.fn(),
        coarsePointer: () => true,
      });
      expect(layer.querySelector('[data-ogm-stick-zone="aim"]')).toBeNull();
      expect(layer.querySelector<HTMLElement>('[data-stick="aim"]')!.style.opacity).toBe('');
      overlay.dispose();
    });
  });

  /* Kevin (#1531 r3): the shield sits fixed at bottom middle, and dragging it turns the hero while blocking. */
  it('pins a bottom-center button and steers its drag stick while it is held', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick', aim: 'stick', block: 'button', potion: 'button' },
        controls: {
          gameplay: {
            layout: 'two-stick',
            stick: 'move',
            secondStick: 'aim',
            secondStickMode: 'floating',
            buttons: [
              {
                action: 'block',
                icon: 'block',
                label: 'Block',
                behavior: 'hold',
                position: 'bottom-center',
                dragStick: 'aim',
              },
              { action: 'potion', icon: 'potion', label: 'Potion', behavior: 'tap' },
            ],
          },
        },
      },
      touch: 'two-stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    const block = layer.querySelector<HTMLElement>('[data-action="block"]')!;
    expect([block.style.left, block.style.bottom, block.style.width]).toEqual(['50%', '24px', '64px']);
    expect(block.style.transform).toContain('translate(-50%');
    expect(block.dataset.ogmSafeSide).toBeUndefined();
    /* The other buttons keep the places they had. */
    expect(layer.querySelector<HTMLElement>('[data-action="potion"]')!.style.bottom).toBe('146px');
    const last = () => onFrame.mock.lastCall![0].actions as Record<string, unknown>;
    block.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 160, clientY: 420 }));
    block.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 165, clientY: 420 }));
    expect(last().block).toBe(true);
    const aim = last().aim as { x: number; y: number } | undefined;
    expect(aim ?? { x: 0, y: 0 }).toEqual({ x: 0, y: 0 });
    block.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 160, clientY: 395 }));
    expect(last()).toMatchObject({ block: true, aim: { x: 0, y: -0.5 } });
    block.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 160, clientY: 395 }));
    expect(last()).toMatchObject({ block: false, aim: { x: 0, y: 0 } });
    overlay.dispose();
  });

  it.each([
    ['stick', 320, 480],
    ['two-stick', 320, 480],
    ['stick', 568, 320],
    ['two-stick', 568, 320],
  ] as const)('lays out five buttons and the %s controls on a %ix%i layer without overlap', (touch, width, height) => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick', look: 'stick', a: 'button', b: 'button', c: 'button', d: 'button', e: 'button' },
      },
      touch,
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    /* The floating stick's zone lies under the controls by design; the drawn controls must not overlap. */
    const rects = [...layer.querySelectorAll<HTMLElement>(':scope > :not([data-ogm-stick-zone])')].map((element) =>
      rect(element, width, height),
    );
    expect(rects).toHaveLength(touch === 'two-stick' ? 7 : 6);
    for (const [i, first] of rects.entries()) {
      expect(first.left).toBeGreaterThanOrEqual(0);
      expect(first.top).toBeGreaterThanOrEqual(0);
      expect(first.right).toBeLessThanOrEqual(width);
      expect(first.bottom).toBeLessThanOrEqual(height);
      for (const second of rects.slice(i + 1)) expect(overlaps(first, second)).toBe(false);
    }
    overlay.dispose();
  });
});

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** jsdom has no layout, so resolve the overlay's absolute insets against a phone-sized layer by hand. */
function rect(element: HTMLElement, width: number, height: number): Rect {
  const px = (value: string) => Number.parseFloat(value);
  const w = px(element.style.width);
  const h = px(element.style.height);
  const left =
    element.style.left !== 'auto' && element.style.left !== ''
      ? px(element.style.left)
      : width - px(element.style.right) - w;
  const top = height - px(element.style.bottom) - h;
  return { left, top, right: left + w, bottom: top + h };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
