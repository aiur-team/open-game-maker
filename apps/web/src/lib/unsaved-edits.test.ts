import { expect, it } from 'vitest';

import { forgetUnsavedEdits, UNSAVED_EDITS } from './unsaved-edits';

it('leaves nothing of the account in the browser at sign-out, and keeps the settings', () => {
  localStorage.setItem(`${UNSAVED_EDITS}one/game/main/1`, 'change');
  localStorage.setItem('ogm.theme', 'dark');
  sessionStorage.setItem('ogm-message-draft:["one","job"]', 'half a message');
  sessionStorage.setItem('ogm-message-key:["job","a message"]', '{}');
  forgetUnsavedEdits();
  expect(Object.keys(sessionStorage)).toEqual([]);
  expect(Object.keys(localStorage)).toEqual(['ogm.theme']);
  localStorage.clear();
});
