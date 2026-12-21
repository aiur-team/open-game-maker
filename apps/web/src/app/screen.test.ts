import { expect, it } from 'vitest';

import { hidesChatBar } from './screen';

it('hides the chat bar on live play, settings and only the New Game Logo step', () => {
  expect(hidesChatBar('/g/game-1', '')).toBe(true);
  expect(hidesChatBar('/g/game-1', '?mode=edit')).toBe(false);
  expect(hidesChatBar('/settings/sound', '')).toBe(true);
  // The Logo step is a form with its own description field (Kevin, 2026-12-19), so the chat bar would be a second input.
  expect(hidesChatBar('/new', '?step=logo')).toBe(true);
  expect(hidesChatBar('/new', '?step=sound')).toBe(false);
  expect(hidesChatBar('/games', '?step=logo')).toBe(false);
});
