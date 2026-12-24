import { expect, it } from 'vitest';

import { createTextEntry } from './text-entry.js';

/* A phone may report the caret before it has moved it behind the word that it put in. */
it.each([2, 3, 4])("drops a suggestion's space before any letter, with the caret at %s", (caret) => {
  const entry = createTextEntry({ kind: 'initials', maxLength: 3 });
  entry.edit('KEV ', caret);
  expect(entry.value).toBe('KEV');
});

it('says which letters found no room', () => {
  const entry = createTextEntry({ kind: 'initials', maxLength: 3 });
  entry.edit('KEVX');
  expect([entry.value, entry.surplus.text]).toEqual(['KEV', 'X']);
});
