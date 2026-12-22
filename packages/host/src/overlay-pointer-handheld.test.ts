import { expect, it, vi } from 'vitest';

import { TouchOverlay } from './overlay.js';

it('hides pointer touch buttons while keeping physical gamepad pointer input active', () => {
  const layer = document.createElement('div');
  const onFrame = vi.fn();
  document.body.append(layer);
  const overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame,
    touch: 'tap',
    coarsePointer: () => true,
    inputs: {
      actions: { cursor: 'stick', click: 'button', context: 'button', grab: 'button', zoom: 'axis' },
      controls: {
        gameplay: {
          layout: 'tap',
          kind: 'pointer',
          pointer: {
            position: 'cursor',
            primary: 'click',
            secondary: 'context',
            drag: 'grab',
            zoom: 'zoom',
          },
          buttons: [],
        },
      },
    },
  });
  try {
    const buttons = layer.querySelector<HTMLElement>('.ogm-pointer-buttons')!;
    expect(buttons.hidden).toBe(false);
    overlay.setOnScreenControls('hide');
    expect(buttons.hidden).toBe(true);
    overlay.acceptPointerGamepad({
      playerIndex: 0,
      tick: 16,
      source: 'gamepad',
      actions: {
        cursor: { x: 1, y: 0 },
        click: true,
        context: false,
        grab: false,
        zoom: 0,
      },
    });
    expect(onFrame).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'gamepad',
        actions: expect.objectContaining({ click: true }),
      }),
    );
    overlay.acceptPointerGamepad({
      playerIndex: 0,
      tick: 32,
      source: 'gamepad',
      actions: { cursor: { x: 0, y: 0 }, click: false, context: false, grab: false, zoom: 0 },
    });
    const surface = layer.querySelector<HTMLElement>('[aria-label="Game pointer"]')!;
    onFrame.mockClear();
    surface.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', bubbles: true }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: 'keyboard',
        actions: expect.objectContaining({ grab: true }),
      }),
    );
    expect(onFrame.mock.lastCall?.[0].cancelPending).toBeUndefined();
    overlay.setOnScreenControls('show');
    expect(buttons.hidden).toBe(false);
    onFrame.mockClear();
    overlay.setOnScreenControls('hide');
    expect(onFrame).not.toHaveBeenCalled();
    surface.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: 'keyboard',
        actions: expect.objectContaining({ grab: true, click: true }),
      }),
    );
  } finally {
    overlay.dispose();
    layer.remove();
  }
});
