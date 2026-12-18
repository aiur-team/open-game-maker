import { expect, it, vi } from 'vitest';
import { TouchOverlay } from './overlay.js';

it('moves the stick and action buttons when the player changes button side', () => {
  const layer = document.createElement('div');
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: { move: 'stick', jump: 'button' } },
    touch: 'stick',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => true,
  });
  /* No control set: jump takes the default diamond's top slot (#3401). */
  expect(layer.querySelector<HTMLElement>('[data-action="jump"]')!.style.right).toBe('80px');
  overlay.setTouchSide('left');
  expect(layer.querySelector<HTMLElement>('[data-action="jump"]')!.style.left).toBe('80px');
  expect(layer.querySelector<HTMLElement>('[data-stick="move"]')!.style.right).toBe('24px');
  expect(layer.querySelector<HTMLElement>('[data-action="jump"]')!.dataset.ogmSafeSide).toBe('left');
  expect(layer.querySelector<HTMLElement>('[data-stick="move"]')!.dataset.ogmSafeSide).toBe('right');
  expect(layer.querySelector<HTMLElement>('[data-action="jump"]')!.dataset.side).toBe('left');
  overlay.setTouchSide('right');
  expect(layer.querySelector<HTMLElement>('[data-action="jump"]')!.style.right).toBe('80px');
  overlay.dispose();
});

it('swaps declared touch groups without changing their actions', () => {
  const layer = document.createElement('div');
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: { left: 'button', right: 'button' }, touchGroups: { left: ['left'], right: ['right'] } },
    touch: 'stick',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => true,
  });
  overlay.setTouchSide('left');
  expect(layer.querySelector<HTMLElement>('[data-action="left"]')!.style.right).not.toBe('auto');
  expect(layer.querySelector<HTMLElement>('[data-action="right"]')!.style.left).not.toBe('auto');
  expect(layer.querySelector<HTMLElement>('[data-action="left"]')!.dataset.ogmSafeSide).toBe('right');
  expect(layer.querySelector<HTMLElement>('[data-action="right"]')!.dataset.ogmSafeSide).toBe('left');
  overlay.dispose();
});

it('moves a declared d-pad and compact buttons with side-aware landscape anchors', () => {
  const layer = document.createElement('div');
  const overlay = new TouchOverlay({
    layer,
    inputs: {
      actions: { move: 'stick', jump: 'button' },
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
  overlay.setTouchSide('left');
  const pad = layer.querySelector<HTMLElement>('[data-ogm-dpad]')!;
  const button = layer.querySelector<HTMLElement>('[data-ogm-compact-button]')!;
  expect(pad.dataset.side).toBe('right');
  expect(pad.style.right).toBe('24px');
  expect(pad.dataset.ogmSafeSide).toBe('right');
  expect(button.dataset.side).toBe('left');
  const styles = [...document.querySelectorAll('style')].map((style) => style.textContent).join('\n');
  expect(styles).toContain('[data-ogm-dpad][data-side="right"]');
  expect(styles).toContain('[data-ogm-compact-button][data-side="left"]');
  expect(styles).toContain('[data-ogm-safe-side="left"] { transform: translate(env(safe-area-inset-left');
  expect(styles).toContain('[data-ogm-safe-side="right"] { transform: translate(calc(-1 * env(safe-area-inset-right');
  overlay.dispose();
});
