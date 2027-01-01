import { expect, it } from 'vitest';

import { hidesChatBar } from './screen';

it('hides the chat bar on a game, settings and the New Game steps with a field of their own', () => {
  expect(hidesChatBar('/g/game-1', '')).toBe(true);
  // The editor has its own message box at the bottom (Kevin, 2026-12-22: "pin message chats to the bottom in all
  // contexts"). Its boards have no other, and the bar's own approved spec (#2490) keeps it off there.
  expect(hidesChatBar('/g/game-1', '?mode=edit')).toBe(true);
  expect(hidesChatBar('/g/game-1/versions', '')).toBe(false);
  expect(hidesChatBar('/settings/tools', '')).toBe(true);
  expect(hidesChatBar('/settings/tools/ui', '')).toBe(false);
  // The Logo step is a form with its own description field (Kevin, 2026-12-19), so the chat bar would be a second input.
  expect(hidesChatBar('/new', '?step=logo')).toBe(true);
  // Talk it through is a chat with its own message box at the bottom. NewGameChat.dc.html has no other.
  expect(hidesChatBar('/new', '?step=talk')).toBe(true);
  expect(hidesChatBar('/new', '?step=sound')).toBe(false);
  expect(hidesChatBar('/games', '?step=logo')).toBe(false);
});
