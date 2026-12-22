import { act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { cleanUp, openTools, rings } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

it('leaves the canvas alone while the game plays, and keeps the selection', async () => {
  const editor = await openTools({ placed: { one: [0.25, 0.25] } });
  act(() => editor.session().setSelection(['one']));
  editor.play(true);
  expect(document.querySelector('.ev-canvas')).toBeNull();
  editor.play(false);
  expect(rings()).toBe(1);
});

it('selects nothing in the next category', async () => {
  const editor = await openTools({ placed: { one: [0.25, 0.25] } });
  act(() => editor.session().setSelection(['one']));
  await editor.press('Stage');
  expect(editor.session().selection).toEqual([]);
  expect(editor.game.select).toHaveBeenLastCalledWith([]);
});
