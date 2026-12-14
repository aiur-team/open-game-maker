import { TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';
import { expect, it } from 'vitest';
import { setMenuControlInputs } from '../menu/host-frames.js';
import { SdkHostApi } from './host-api.js';

it('gives a prompt the icon the host draws for the action, following the current control set', () => {
  const host = new SdkHostApi(
    () => undefined,
    () => undefined,
  );
  setMenuControlInputs({
    actions: { move: 'stick', open: 'button', strike: 'button' },
    icons: { strike: 'cast' },
    controls: {
      gameplay: {
        layout: 'stick',
        stick: 'move',
        buttons: [{ action: 'open', icon: 'use', label: 'Open', behavior: 'tap' }],
      },
      shop: { layout: 'tap', buttons: [{ action: 'open', icon: 'confirm', label: 'Buy', behavior: 'tap' }] },
    },
  });
  expect(host.controls.glyph('open')).toEqual({ icon: 'use', svg: TOUCH_ICON_SVG.use });
  host.controls.set({ layout: 'shop' });
  expect(host.controls.glyph('open').icon).toBe('confirm');
  expect(host.controls.glyph('strike').icon).toBe('cast');
  expect(host.controls.glyph('jump').icon).toBe('jump');
});
