import { expect, it } from 'vitest';

import { validateCard } from '../src/card.js';
import { cardFixtureDocs } from './helpers.js';

it('accepts nested voice subkinds while rejecting malformed or unrelated values', () => {
  const card = structuredClone(
    cardFixtureDocs().find(({ file }) => file === 'audio-sfx-kenney-rpg-book-open.json')!.doc,
  ) as {
    subkind: string;
  };
  for (const subkind of ['voice', 'voice/dialogue', 'voice/character/dialogue']) {
    card.subkind = subkind;
    expect(validateCard(card).ok, subkind).toBe(true);
  }
  for (const subkind of ['voice/', 'voice//dialogue', 'voice/../dialogue', 'sfx/unregistered']) {
    card.subkind = subkind;
    expect(validateCard(card).ok, subkind).toBe(false);
  }
});
