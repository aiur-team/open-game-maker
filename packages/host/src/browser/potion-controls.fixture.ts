import type { Page } from '@playwright/test';

export async function setPotionControls(page: Page, hand: 'left' | 'right'): Promise<void> {
  await page.evaluate((side) => {
    const overlay = window.__host.frame.overlay;
    overlay.setInputs(
      {
        actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button', heal: 'button', fire: 'button' },
        controls: {
          gameplay: {
            layout: 'two-stick',
            stick: 'move',
            secondStick: 'aim',
            secondStickMode: 'floating',
            secondStickTap: 'attack',
            buttons: [
              { action: 'block', icon: 'block', label: 'Block', behavior: 'hold', position: 'bottom-center' },
              { action: 'heal', icon: 'heart', label: 'Health potion', behavior: 'tap', position: 'mid-left' },
              { action: 'fire', icon: 'flame', label: 'Fire potion', behavior: 'tap', position: 'mid-right' },
            ],
          },
        },
      },
      'two-stick',
    );
    overlay.setTouchSide(side);
    overlay.setLayout('gameplay');
  }, hand);
}
