import { expect, it } from 'vitest';

import { KeyboardInput } from './keyboard.js';

it('takes the keyboard focus without a ring around the picture (#4433)', () => {
  const canvas = document.body.appendChild(document.createElement('canvas'));
  const keyboard = new KeyboardInput(
    canvas,
    {},
    () => undefined,
    () => undefined,
  );
  canvas.focus();
  expect(document.activeElement).toBe(canvas);
  expect(canvas.style.outline).toBe('none');
  keyboard.dispose();
  canvas.remove();
});
