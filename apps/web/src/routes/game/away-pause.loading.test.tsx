import { cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { readAway } from './away-storage';
import { fakeFrame, mount } from './away-pause.test-fixture';

afterEach(cleanup);

it('keeps the snapshot when the menu closes before the game is there', () => {
  const kept = JSON.stringify({ buildId: 'b1', save: { saveSchemaVersion: 1, data: { counter: 7 } } });
  sessionStorage.setItem('ogm.away.game', kept);
  const { rerender, initial } = mount({ frame: undefined, menuOpen: true });
  rerender({ ...initial, menuOpen: false });
  expect(sessionStorage.getItem('ogm.away.game')).toBe(kept);
});

/* A second reload, or a phone that closes the tab again, before the game is back (#5229). */
it('does not make a run that is over a recent one when the page goes before the game says anything', () => {
  const save = { saveSchemaVersion: 1, data: { counter: 7 } };
  const note = { buildId: 'b1', save, at: 1_000, inPlay: false };
  sessionStorage.setItem('ogm.away.game', JSON.stringify(note));
  mount({ frame: fakeFrame({}).controller });
  window.dispatchEvent(new Event('pagehide'));
  expect(readAway('game', 'b1')).toEqual(note);
});
