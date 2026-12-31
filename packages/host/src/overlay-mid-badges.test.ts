import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/game';
import { TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

import { TouchOverlay } from './overlay.js';

/*
 * Kevin, 2026-12-10 (open-games #1730): "replace single potion button with a heart and a flame button at the mid
 * left and mid right of the hud". The host draws them (#2395): icons, edge positions, and a count that greys at 0.
 */

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function pointer(type: string, pointerId = 1, { x = 0, y = 0 } = {}): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId, clientX: x, clientY: y });
  return event;
}

type ControlSet = NonNullable<GameManifest['inputs']['controls']>[string];

/** Goblin Cellar's shape: a move stick, a floating aim stick, Block at the bottom centre, heart and flame mid. */
function cellar(set: Partial<ControlSet> = {}) {
  const layer = document.createElement('div');
  document.body.append(layer);
  const onFrame = vi.fn();
  const overlay = new TouchOverlay({
    layer,
    inputs: {
      actions: {
        move: 'stick',
        aim: 'stick',
        block: 'button',
        healthPotion: 'button',
        firePotion: 'button',
        attack: 'button',
        use: 'button',
      },
      controls: {
        gameplay: {
          layout: 'two-stick',
          stick: 'move',
          secondStick: 'aim',
          secondStickMode: 'floating',
          buttons: [
            { action: 'block', icon: 'block', label: 'Block', behavior: 'hold', position: 'bottom-center' },
            { action: 'healthPotion', icon: 'heart', label: 'Health potion', behavior: 'tap', position: 'mid-left' },
            { action: 'firePotion', icon: 'flame', label: 'Fire potion', behavior: 'tap', position: 'mid-right' },
          ],
          ...set,
        },
      },
    },
    touch: 'two-stick',
    playerIndex: 0,
    onFrame,
    coarsePointer: () => true,
  });
  const button = (action: string) => layer.querySelector<HTMLElement>(`[data-action="${action}"]`)!;
  const last = () => onFrame.mock.lastCall?.[0].actions as Record<string, unknown> | undefined;
  return { layer, overlay, onFrame, button, last };
}

describe('heart and flame buttons at mid-left and mid-right', () => {
  it('draws the heart and flame line icons', () => {
    const { overlay, button } = cellar();
    const heart = button('healthPotion').querySelector<HTMLElement>('[data-icon]')!;
    const flame = button('firePotion').querySelector<HTMLElement>('[data-icon]')!;
    expect([heart.dataset.icon, flame.dataset.icon]).toEqual(['heart', 'flame']);
    const drawn = (svg: string) => Object.assign(document.createElement('span'), { innerHTML: svg }).innerHTML;
    expect(heart.innerHTML).toBe(drawn(TOUCH_ICON_SVG.heart));
    expect(flame.innerHTML).toBe(drawn(TOUCH_ICON_SVG.flame));
    for (const svg of [TOUCH_ICON_SVG.heart, TOUCH_ICON_SVG.flame]) {
      expect(svg).toContain('stroke-width="16" stroke-linecap="round" stroke-linejoin="round"');
    }
    expect(button('healthPotion').textContent).toBe('');
    overlay.dispose();
  });

  it.each([
    ['right', 'left', 'right'],
    ['left', 'right', 'left'],
  ] as const)('stands them at the edges for a %s hand (heart %s, flame %s)', (hand, heartSide, flameSide) => {
    const { overlay, button } = cellar();
    overlay.setTouchSide(hand);
    for (const [action, side] of [
      ['healthPotion', heartSide],
      ['firePotion', flameSide],
    ] as const) {
      const control = button(action);
      expect(control.dataset.ogmMid).toBe(side);
      expect(control.dataset.side).toBe(side);
      expect(control.style[side]).toBe('24px');
      expect(control.style[side === 'left' ? 'right' : 'left']).toBe('auto');
      expect([control.style.width, control.style.height]).toEqual(['56px', '56px']);
      /* The stylesheet sets the height and the safe-area shift; no inline bottom, cluster or corner rules. */
      expect(control.style.bottom).toBe('');
      expect(control.style.transform).toBe('');
      expect(control.dataset.ogmSafeSide).toBeUndefined();
      expect(control.dataset.ogmCompactButton).toBeUndefined();
      /* Clear above the floating zones (half the screen by default) on both edges alike. */
      expect(control.style.getPropertyValue('--ogm-mid-floor')).toBe('50%');
    }
    /* Block stays at the bottom centre. */
    expect(button('block').style.left).toBe('50%');
    overlay.dispose();
  });

  it('keeps clear of the tallest floating zone and centres when no stick floats', () => {
    const tall = cellar({ secondStickZone: { width: 0.4, height: 0.7 } });
    expect(tall.layer.hasAttribute('data-ogm-mid-controls')).toBe(true);
    expect(tall.button('healthPotion').style.getPropertyValue('--ogm-mid-floor')).toBe('70%');
    expect(tall.button('firePotion').style.getPropertyValue('--ogm-mid-floor')).toBe('70%');
    tall.overlay.setLayout('none');
    expect(tall.layer.hasAttribute('data-ogm-mid-controls')).toBe(false);
    tall.overlay.dispose();
    const fixed = cellar({ stickMode: 'fixed', secondStickMode: 'fixed' });
    expect(fixed.button('firePotion').style.getPropertyValue('--ogm-mid-floor')).toBe('0%');
    fixed.overlay.dispose();
  });

  it('keeps a direct press on the resting stick clear of the potion and measures input from the thumb', () => {
    const { overlay, layer, button, last } = cellar();
    const stick = layer.querySelector<HTMLElement>('[data-stick="move"]')!;
    /* A short landscape viewport can leave the resting disc above the top of its activation zone. */
    stick.getBoundingClientRect = () => new DOMRect(24, 186, 102, 102);
    button('healthPotion').getBoundingClientRect = () => new DOMRect(24, 82, 56, 56);

    stick.dispatchEvent(pointer('pointerdown', 1, { x: 75, y: 194 }));
    expect(stick.style.translate).toBe('0px -15px');
    stick.dispatchEvent(pointer('pointermove', 1, { x: 75, y: 174 }));
    expect(last()?.move).toEqual({ x: 0, y: -0.4 });
    stick.dispatchEvent(pointer('pointerup', 1, { x: 75, y: 174 }));

    stick.dispatchEvent(pointer('pointerdown', 2, { x: 75, y: 232 }));
    expect(stick.style.translate).toBe('0px -5px');
    overlay.dispose();
  });

  it('closes the cluster up behind a mid button, so the next button takes the primary slot', () => {
    const layer = document.createElement('div');
    const overlay = new TouchOverlay({
      layer,
      inputs: {
        actions: { move: 'stick', heal: 'button', attack: 'button', jump: 'button' },
        controls: {
          gameplay: {
            layout: 'stick',
            stick: 'move',
            buttons: [
              { action: 'heal', icon: 'heart', label: 'Heal', behavior: 'tap', position: 'mid-left' },
              { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
              { action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap' },
            ],
          },
        },
      },
      touch: 'stick',
      playerIndex: 0,
      onFrame: vi.fn(),
      coarsePointer: () => true,
    });
    const attack = layer.querySelector<HTMLElement>('[data-action="attack"]')!;
    const jump = layer.querySelector<HTMLElement>('[data-action="jump"]')!;
    expect([attack.style.width, attack.style.right, attack.style.bottom]).toEqual(['64px', '24px', '24px']);
    expect([jump.style.width, jump.style.right]).toEqual(['44px', '110px']);
    overlay.dispose();
  });

  it.each(['left', 'right'] as const)('keeps the second cluster row inward of a mid button for %s hands', (hand) => {
    const { overlay, button } = cellar({
      buttons: [
        { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
        { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
        { action: 'healthPotion', icon: 'heart', label: 'Health potion', behavior: 'tap' },
        { action: 'use', icon: 'use', label: 'Use', behavior: 'tap' },
        { action: 'firePotion', icon: 'flame', label: 'Fire potion', behavior: 'tap', position: 'mid-right' },
      ],
    });
    overlay.setTouchSide(hand);
    const mid = button('firePotion');
    const secondRow = button('use');
    expect(Number.parseFloat(secondRow.style[hand])).toBeGreaterThanOrEqual(
      Number.parseFloat(mid.style[hand]) + Number.parseFloat(mid.style.width),
    );
    expect(button('attack').style[hand]).toBe('24px');
    overlay.dispose();
  });

  it.each(['left', 'right'] as const)(
    'moves the first cluster row inward when a mid button overlaps for %s hands',
    (hand) => {
      let resize = () => {};
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resize = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      const { overlay, button } = cellar({
        secondStickZone: { width: 0.5, height: 0.7 },
        buttons: [
          { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
          { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
          { action: 'use', icon: 'use', label: 'Use', behavior: 'tap' },
          { action: 'firePotion', icon: 'flame', label: 'Fire potion', behavior: 'tap', position: 'mid-right' },
        ],
      });
      overlay.setTouchSide(hand);
      const row = ['attack', 'block', 'use'].map(button);
      const primary = row[0]!;
      const mid = button('firePotion');
      const midX = hand === 'right' ? 488 : 24;
      const primaryX = hand === 'right' ? 480 : 24;
      mid.getBoundingClientRect = () => new DOMRect(midX, 74, 56, 56);
      primary.getBoundingClientRect = () => new DOMRect(primaryX, 120, 64, 64);
      resize();

      const shift = hand === 'right' ? -76 : 76;
      expect(row.map((control) => control.style.translate)).toEqual(Array(3).fill(`${shift}px`));
      expect(primary.style.width).toBe('64px');
      expect(mid.style.translate).toBe('');

      primary.getBoundingClientRect = () => new DOMRect(primaryX + shift, 140, 64, 64);
      resize();
      expect(row.map((control) => control.style.translate)).toEqual(['', '', '']);
      overlay.dispose();
    },
  );

  it('places mid buttons inside the safe insets, above the zone floor and below the top edge', () => {
    const { overlay } = cellar();
    const css = document.getElementById('ogm-touch-landscape-style')!.textContent!;
    expect(css).toContain('--ogm-mid-ceiling: calc(100% - 130px - env(safe-area-inset-top, 0px));');
    expect(css).toContain(
      '[data-ogm-mid-controls] > [data-ogm-stick-zone] {\n  max-height: calc(var(--ogm-mid-ceiling) - 84px);',
    );
    expect(css).toContain(
      '[data-ogm-mid] {\n  bottom: min(max(calc(50% - 28px), calc(var(--ogm-mid-floor) + 84px)), calc(var(--ogm-mid-ceiling) - max(0px, var(--game-cover-top, 0px) - 18px)));',
    );
    expect(css).toContain('[data-ogm-mid="left"] { transform: translateX(env(safe-area-inset-left, 0px)); }');
    expect(css).toContain(
      '[data-ogm-mid="right"] { transform: translateX(calc(-1 * env(safe-area-inset-right, 0px))); }',
    );
    overlay.dispose();
  });
});

describe('count badges', () => {
  it('shows each count, greys a button at 0 and ignores its presses', () => {
    const { overlay, button, last } = cellar();
    overlay.setBadges({ healthPotion: 2, firePotion: 0 });
    const heart = button('healthPotion');
    const flame = button('firePotion');
    expect(heart.querySelector('[data-badge]')!.textContent).toBe('2');
    expect(flame.querySelector('[data-badge]')!.textContent).toBe('0');
    expect(heart.getAttribute('aria-label')).toBe('Health potion, 2');
    expect([heart.style.opacity, heart.getAttribute('aria-disabled')]).toEqual(['', null]);
    expect([flame.style.opacity, flame.getAttribute('aria-disabled')]).toEqual(['0.4', 'true']);
    expect(button('block').querySelector('[data-badge]')).toBeNull();

    const down = pointer('pointerdown', 3);
    flame.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(last()?.firePotion).toBeUndefined();
    heart.dispatchEvent(pointer('pointerdown', 4));
    expect(last()).toMatchObject({ healthPotion: true });
    expect(last()?.firePotion).toBeUndefined();
    heart.dispatchEvent(pointer('pointerup', 4));

    overlay.setBadges({ healthPotion: 2, firePotion: 1 });
    expect([flame.style.opacity, flame.getAttribute('aria-disabled')]).toEqual(['', null]);
    flame.dispatchEvent(pointer('pointerdown', 5));
    expect(last()).toMatchObject({ firePotion: true });
    overlay.dispose();
  });

  it('lets go of a press when its button greys under the thumb', () => {
    const { overlay, button, last } = cellar();
    overlay.setBadges({ healthPotion: 1 });
    button('healthPotion').dispatchEvent(pointer('pointerdown', 2));
    expect(last()).toMatchObject({ healthPotion: true });
    overlay.setBadges({ healthPotion: 0 });
    expect(last()).toMatchObject({ healthPotion: false });
    overlay.dispose();
  });

  it('keeps counts across a re-render and drops them when the next call leaves them out', () => {
    const { overlay, button } = cellar();
    overlay.setBadges({ firePotion: 0 });
    overlay.setTouchSide('left');
    expect(button('firePotion').style.opacity).toBe('0.4');
    expect(button('firePotion').querySelector('[data-badge]')!.textContent).toBe('0');
    overlay.setBadges({ firePotion: 120 });
    expect(button('firePotion').querySelector('[data-badge]')!.textContent).toBe('99+');
    overlay.setBadges();
    expect(button('firePotion').querySelector('[data-badge]')).toBeNull();
    expect(button('firePotion').style.opacity).toBe('');
    expect(button('firePotion').getAttribute('aria-label')).toBe('Fire potion');
    overlay.dispose();
  });

  it('dims a stocked button, releases a held press, and enables it at the same count', () => {
    const { overlay, button, last } = cellar();
    const badges = { healthPotion: 2 };
    const heart = button('healthPotion');
    overlay.setButtonState({ badges });
    heart.dispatchEvent(pointer('pointerdown', 2));
    expect(last()?.healthPotion).toBe(true);
    overlay.setButtonState({ badges, disabled: { healthPotion: true } });
    expect(last()?.healthPotion).toBe(false);
    expect(heart.querySelector('[data-badge]')?.textContent).toBe('2');
    expect(heart.style.opacity).toBe('0.4');
    heart.dispatchEvent(pointer('pointerdown', 3));
    expect(last()?.healthPotion).toBe(false);
    overlay.setButtonState({ badges, disabled: { healthPotion: false } });
    expect(heart.style.opacity).toBe('');
    heart.dispatchEvent(pointer('pointerdown', 4));
    expect(last()?.healthPotion).toBe(true);
    overlay.dispose();
  });
});
