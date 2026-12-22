import { POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY, TOUCH_SURFACE_CAPABILITY } from '@ogm/contracts/input';
import { expect, it } from 'vitest';

import { missingPointerControls } from './boot-capabilities.js';

it('requires touch capability for a named control set beyond gameplay', () => {
  const inputs = {
    actions: {},
    controls: {
      menu: {
        layout: 'tap' as const,
        kind: 'pointer' as const,
        touchEvents: true,
        pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' },
        buttons: [],
      },
    },
  };
  expect(missingPointerControls(new Set([POINTER_CONTROLS_CAPABILITY]), inputs)?.message).toMatch(/touch contacts/);
});

it('tells the player to update when an older host would drop a stick set with touch contacts', () => {
  const inputs = {
    actions: { move: 'stick' as const },
    controls: { gameplay: { layout: 'stick' as const, stick: 'move', touchEvents: true, buttons: [] } },
  };
  const older = [POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY];
  expect(missingPointerControls(new Set(older), inputs)?.message).toBe(
    'This game needs a newer version of Open Game Maker. Reload and try again.',
  );
  expect(missingPointerControls(new Set([...older, TOUCH_SURFACE_CAPABILITY]), inputs)).toBeUndefined();
});
