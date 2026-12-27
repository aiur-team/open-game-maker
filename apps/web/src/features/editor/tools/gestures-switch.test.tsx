import { afterEach, expect, it, vi } from 'vitest';

import { useCanvasView } from '../canvas-view';
import { cleanUp, crates, creator, on, openTools } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(() => {
  cleanUp();
  window.history.replaceState(null, '', '/');
});

const { drag } = creator('touch');
const manifest = { gizmos: { crate: ['translate'] } } as never;

it('lets a finger take an unselected thing of a level with ?finger=thing', async () => {
  window.history.replaceState(null, '', '/?finger=thing');
  const editor = await openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25] }), manifest });
  await drag(editor, on(0.25, 0.25), on(0.5, 0.5));
  await vi.waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(1));
  expect(useCanvasView.getState()).toMatchObject({ x: 0, y: 0 });
});

it('lets a finger take nothing unselected in the arena with ?finger=view', async () => {
  window.history.replaceState(null, '', '/?finger=view');
  const editor = await openTools({ placed: { one: [0.25, 0.25] } });
  const before = editor.positions();
  await drag(editor, on(0.25, 0.25), on(0.5, 0.5));
  expect(editor.positions()).toEqual(before);
  expect(useCanvasView.getState()).toMatchObject({ x: 100, y: 200 });
});
