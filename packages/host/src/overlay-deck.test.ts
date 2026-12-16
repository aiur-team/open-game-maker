import { expect, it, vi } from 'vitest';

import { TouchOverlay } from './overlay.js';

it('reveals controls on a fine-pointer touchscreen until a fresh pad press', () => {
  let now = 0;
  const layer = document.createElement('div');
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: { jump: 'button' } },
    touch: 'stick',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => false,
    now: () => now,
  });
  try {
    overlay.noteGamepadInput(now, true);
    expect(layer.hidden).toBe(true);
    overlay.noteTouchInput();
    expect(layer.hidden).toBe(false);
    now = 100;
    overlay.noteGamepadInput(now, false);
    expect(layer.hidden).toBe(false);
    overlay.noteGamepadInput(now, true);
    expect(layer.hidden).toBe(true);
    overlay.setLoading(true);
    overlay.noteTouchInput();
    expect(layer.hidden).toBe(true);
    overlay.setLoading(false);
    expect(layer.hidden).toBe(false);
    overlay.setLayout('none');
    overlay.noteTouchInput();
    expect(layer.hidden).toBe(true);
    overlay.setLayout('gameplay');
    expect(layer.hidden).toBe(false);
    overlay.setEnabled(false);
    expect(layer.hidden).toBe(true);
  } finally {
    overlay.dispose();
  }
});

it('restores coarse-pointer controls after the existing gamepad timeout or a host touch', () => {
  vi.useFakeTimers();
  const parent = document.createElement('div');
  const game = document.createElement('div');
  const layer = document.createElement('div');
  parent.append(game, layer);
  document.body.append(parent);
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: { jump: 'button' } },
    touch: 'stick',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => true,
    now: () => Date.now(),
  });
  try {
    expect(layer.hidden).toBe(false);
    overlay.noteGamepadInput(Date.now(), true);
    expect(layer.hidden).toBe(true);
    vi.advanceTimersByTime(3_000);
    expect(layer.hidden).toBe(false);
    overlay.noteGamepadInput(Date.now(), true);
    expect(layer.hidden).toBe(true);
    game.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    expect(layer.hidden).toBe(false);
  } finally {
    overlay.dispose();
    parent.remove();
    vi.useRealTimers();
  }
});

it.each(['mouse', 'pen'])('keeps the controls usable when clicked with a %s', (pointerType) => {
  const layer = document.createElement('div');
  document.body.append(layer);
  const onFrame = vi.fn();
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: { jump: 'button' } },
    touch: 'stick',
    playerIndex: 0,
    onFrame,
    coarsePointer: () => false,
  });
  try {
    overlay.noteTouchInput();
    layer
      .querySelector<HTMLButtonElement>('[data-action="jump"]')!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType }));
    expect(layer.hidden).toBe(false);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
  } finally {
    overlay.dispose();
    layer.remove();
  }
});

it('honors the on-screen controls preference without bypassing a disabled or loading game', () => {
  const layer = document.createElement('div');
  const overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: vi.fn(),
    touch: 'stick',
    coarsePointer: () => false,
    inputs: { actions: { move: 'stick', jump: 'button' } },
  });
  try {
    expect(layer.hidden).toBe(true);
    overlay.setOnScreenControls('show');
    expect(layer.hidden).toBe(false);
    overlay.setLoading(true);
    expect(layer.hidden).toBe(true);
    overlay.setLoading(false);
    overlay.setOnScreenControls('hide');
    expect(layer.hidden).toBe(true);
    overlay.setOnScreenControls('auto');
    expect(layer.hidden).toBe(true);
    overlay.noteTouchInput();
    expect(layer.hidden).toBe(false);
  } finally {
    overlay.dispose();
  }
});

it('releases an active touch button when on-screen controls are hidden', () => {
  const layer = document.createElement('div');
  document.body.append(layer);
  const onFrame = vi.fn();
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: { jump: 'button' } },
    touch: 'stick',
    playerIndex: 0,
    onFrame,
    coarsePointer: () => true,
  });
  try {
    layer
      .querySelector<HTMLButtonElement>('[data-action="jump"]')!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch' }));
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
    overlay.setOnScreenControls('hide');
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cancelPending: true,
        actions: { jump: false },
      }),
    );
  } finally {
    overlay.dispose();
    layer.remove();
  }
});
