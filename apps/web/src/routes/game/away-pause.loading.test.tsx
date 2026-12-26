import { cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { mount } from './away-pause.test-fixture';

afterEach(cleanup);

it('keeps the snapshot when the menu closes before the game is there', () => {
  const kept = JSON.stringify({ buildId: 'b1', save: { saveSchemaVersion: 1, data: { counter: 7 } } });
  sessionStorage.setItem('ogm.away.game', kept);
  const { rerender, initial } = mount({ frame: undefined, menuOpen: true });
  rerender({ ...initial, menuOpen: false });
  expect(sessionStorage.getItem('ogm.away.game')).toBe(kept);
});
