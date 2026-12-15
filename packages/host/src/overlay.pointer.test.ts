import { describe, expect, it, vi } from 'vitest';

import { TouchOverlay } from './overlay.js';

describe('pointer overlay', () => {
  it('applies pointer button availability and cancels an active on-screen drag once', () => {
    const layer = document.createElement('div');
    const onFrame = vi.fn();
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
            pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'grab', zoom: 'zoom' },
            buttons: [],
          },
        },
      },
    });
    try {
      const primary = layer.querySelector<HTMLButtonElement>('[data-pointer-action="primary"]')!;
      const drag = layer.querySelector<HTMLButtonElement>('[data-pointer-action="drag"]')!;
      overlay.setButtonState({ badges: { click: 0 } });
      expect(primary.getAttribute('aria-label')).toBe('Click, 0');
      expect(primary.getAttribute('aria-disabled')).toBe('true');
      primary.click();
      expect(onFrame).not.toHaveBeenCalled();

      drag.click();
      expect(onFrame).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ actions: expect.objectContaining({ grab: true }) }),
      );
      overlay.setButtonState({ disabled: { grab: true } });
      expect(drag.getAttribute('aria-disabled')).toBe('true');
      expect(drag.getAttribute('aria-pressed')).toBe('false');
      expect(onFrame).toHaveBeenLastCalledWith(
        expect.objectContaining({ cancelPending: true, actions: expect.objectContaining({ grab: false }) }),
      );
      drag.click();
      overlay.setButtonState({ disabled: { grab: true } });
      expect(onFrame).toHaveBeenCalledTimes(2);
      expect(primary.hasAttribute('aria-disabled')).toBe(false);
    } finally {
      overlay.dispose();
    }
  });
});
