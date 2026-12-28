import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/game';

import { observedInput } from './frame-input.js';
import { TouchOverlay } from './overlay.js';

afterEach(() => document.body.replaceChildren());

function mouse(type: string, values: { pointerId: number; clientX: number; clientY: number }): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { ...values, pointerType: 'mouse', button: 0 });
  return event;
}

const stickGame: GameManifest['inputs'] = {
  actions: { move: 'stick', jump: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      stickMode: 'fixed',
      buttons: [{ action: 'jump', icon: 'jump', label: 'Jump', behavior: 'hold' }],
    },
  },
};

/** A computer: a fine pointer, controls only after a mouse press in the play area. */
function computer(inputs: GameManifest['inputs'] = stickGame, coarse = false) {
  const layer = document.createElement('div');
  document.body.append(layer);
  const onFrame = vi.fn();
  const overlay = new TouchOverlay({
    layer,
    inputs,
    touch: 'stick',
    playerIndex: 0,
    onFrame,
    coarsePointer: () => coarse,
    now: () => Date.now(),
  });
  /* The games host's script in the frame marks a mouse press in the play area. */
  const pressInGame = () =>
    observedInput({ data: { type: 'ogm.frame.other.v1', mouse: true } } as MessageEvent, overlay, undefined);
  return { layer, overlay, onFrame, pressInGame };
}

it('shows the controls on a mouse press in the play area of a game without pointer play', () => {
  const { layer, overlay, pressInGame } = computer();
  try {
    expect(layer.hidden).toBe(true);
    pressInGame();
    expect(layer.hidden).toBe(false);
    /* Nothing is written on the screen for it. */
    expect(layer.textContent).toBe('');
  } finally {
    overlay.dispose();
  }
});

it('hides them at the first key or controller input and shows them again on the next mouse press', () => {
  const { layer, overlay, pressInGame } = computer();
  try {
    pressInGame();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(layer.hidden).toBe(true);
    pressInGame();
    expect(layer.hidden).toBe(false);
    overlay.noteGamepadInput();
    expect(layer.hidden).toBe(true);
    pressInGame();
    expect(layer.hidden).toBe(false);
    /* A key pressed in the frame comes as the same message, without the mark. */
    observedInput({ data: { type: 'ogm.frame.other.v1' } } as MessageEvent, overlay, undefined);
    expect(layer.hidden).toBe(true);
  } finally {
    overlay.dispose();
  }
});

it('never shows them for a game with its own pointer play, even on a screen without the pointer set', () => {
  const pointerGame: GameManifest['inputs'] = {
    actions: { cursor: 'stick', click: 'button', context: 'button', grab: 'button', zoom: 'axis', move: 'stick' },
    controls: {
      gameplay: {
        layout: 'tap',
        kind: 'pointer',
        pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'grab', zoom: 'zoom' },
        buttons: [],
      },
      menu: { layout: 'dpad', stick: 'move', buttons: [] },
    },
  };
  const plain = computer();
  const { layer, overlay, pressInGame } = computer(pointerGame);
  try {
    overlay.setLayout('menu');
    plain.pressInGame();
    pressInGame();
    expect(plain.layer.hidden).toBe(false);
    expect(layer.hidden).toBe(true);
  } finally {
    plain.overlay.dispose();
    overlay.dispose();
  }
});

/* A game that plays with the mouse itself says so; its touch players keep their controls (#4546). */
it('never shows them for a game that declares its own mouse play, and leaves touch as it was', () => {
  const ownMouse: GameManifest['inputs'] = { ...stickGame, mouse: 'game' };
  const desk = computer(ownMouse);
  const phone = computer(ownMouse, true);
  try {
    desk.pressInGame();
    expect(desk.layer.hidden).toBe(true);
    expect(phone.layer.hidden).toBe(false);
    expect(phone.layer.querySelector('[data-stick="move"]')).not.toBeNull();
  } finally {
    desk.overlay.dispose();
    phone.overlay.dispose();
  }
});

/* The overlay starts before the game's manifest arrives; a press while it loads must not count once it has (#4546). */
it('forgets a mouse press made before the manifest said the game takes the mouse', () => {
  const { layer, overlay, pressInGame } = computer({ actions: {} });
  try {
    pressInGame();
    overlay.setInputs({ ...stickGame, mouse: 'game' }, 'stick');
    expect(layer.hidden).toBe(true);
  } finally {
    overlay.dispose();
  }
});

/* Forwarded touches are a finger's play, not the mouse's: such a game still gets the controls for a mouse. */
it('shows them for a game that only takes touches from behind its controls', () => {
  const { layer, overlay, pressInGame } = computer({
    ...stickGame,
    controls: { gameplay: { ...stickGame.controls!.gameplay!, touchEvents: true } },
  });
  try {
    pressInGame();
    expect(layer.hidden).toBe(false);
  } finally {
    overlay.dispose();
  }
});

it('takes a mouse hold on a button and a mouse drag on the stick like a finger', () => {
  const { layer, overlay, onFrame, pressInGame } = computer();
  try {
    pressInGame();
    const jump = layer.querySelector<HTMLElement>('[data-action="jump"]')!;
    jump.dispatchEvent(mouse('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: expect.objectContaining({ jump: true }) }),
    );
    expect(layer.hidden).toBe(false);
    jump.dispatchEvent(mouse('pointerup', { pointerId: 1, clientX: 0, clientY: 0 }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: expect.objectContaining({ jump: false }) }),
    );

    const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
    stick.dispatchEvent(mouse('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 }));
    stick.dispatchEvent(mouse('pointermove', { pointerId: 1, clientX: 40, clientY: 10 }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: expect.objectContaining({ move: { x: 0.6, y: 0 } }) }),
    );
    expect(layer.hidden).toBe(false);
  } finally {
    overlay.dispose();
  }
});

/* A touch device keeps today's rule: a mouse or pen press there counts like a key and hides the controls. */
it('leaves touch devices as they were', () => {
  const desk = computer();
  const { layer, overlay, pressInGame } = computer(stickGame, true);
  try {
    expect(layer.hidden).toBe(false);
    desk.pressInGame();
    pressInGame();
    expect(desk.layer.hidden).toBe(false);
    expect(layer.hidden).toBe(true);
  } finally {
    desk.overlay.dispose();
    overlay.dispose();
  }
});

/* The play area around the frame, on the host's own page, counts too; so does a pen. */
it('shows them for a mouse or pen press beside the frame in the play area', () => {
  for (const pointerType of ['mouse', 'pen']) {
    const { layer, overlay } = computer();
    const wrapper = document.createElement('div');
    const game = document.createElement('div');
    wrapper.append(game, layer);
    document.body.append(wrapper);
    try {
      const press = new Event('pointerdown', { bubbles: true });
      Object.assign(press, { pointerType });
      game.dispatchEvent(press);
      expect(layer.hidden).toBe(false);
    } finally {
      overlay.dispose();
    }
  }
});
