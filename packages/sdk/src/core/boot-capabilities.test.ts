import { POINTER_CONTROLS_CAPABILITY } from '@ogm/contracts/input';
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
