import { afterEach, expect, it } from 'vitest';

import type { ControlSet } from '@ogm/contracts';

import { TouchOverlay } from './overlay.js';

afterEach(() => document.body.replaceChildren());

type Button = ControlSet['buttons'][number];
const button = (action: string, place: Partial<Button>): Button => ({
  action,
  icon: action as Button['icon'],
  label: action,
  behavior: 'tap',
  ...place,
});

it('puts a sided tap button with a diamond slot in the cluster, keeping the rest in their rows (#4927)', () => {
  const layer = document.createElement('div');
  const overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: () => {},
    touch: 'stick',
    coarsePointer: () => true,
    inputs: {
      actions: { left: 'button', right: 'button', back: 'button', confirm: 'button' },
      controls: {
        menu: {
          layout: 'tap',
          buttonLayout: 'diamond',
          buttons: [
            button('left', { side: 'left' }),
            button('right', { side: 'left' }),
            button('back', { slot: 'top' }),
            button('confirm', { slot: 'right' }),
          ],
        },
      },
    },
  });
  overlay.setLayout('menu');
  const placed = [...layer.querySelectorAll<HTMLElement>('[data-action]')].map((shown) => [
    shown.dataset.action,
    shown.dataset.ogmDiamond ?? `row ${shown.dataset.side}`,
  ]);
  expect(placed).toEqual([
    ['left', 'row left'],
    ['right', 'row left'],
    ['back', 'top'],
    ['confirm', 'right'],
  ]);
  /* The left row keeps the size and spacing it has without the slotted buttons. */
  expect(layer.querySelector<HTMLElement>('[data-action="right"]')!.style.left).toBe(
    'calc(6px + 1 * (var(--ogm-pair) + 6px))',
  );
  overlay.dispose();
});
