import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sendsContext, takeContext, useContextChips } from '../../build-chat/context-draft';
import { ChatContext } from '../chat-context/ChatContext';
import { selectPieces } from '../map/open-map';
import { pieceOf } from '../map/edit';
import { AssetCards } from '../place/AssetCards';
import { openEditor, stubAssets } from '../place/place.testing';
import { PlaceLayer } from '../place/PlaceLayer';
import { CRATE, middle, openScene, present, stubMap, wait } from '../place/scene.testing';
import { pointer } from '../tools/tools.testing';
import { PointLayer } from './PointLayer';
import { startPointing, stopPointing, usePointing } from './point-store';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

// #4467: pointing knows things, spots and areas, and no kind of game. The same layer in an arena and on a board.
const chatKey = 'chat';
function Chips() {
  return <output>{JSON.stringify(useContextChips(chatKey).map(({ label, no }) => [no, label]))}</output>;
}
const slots = { assets: AssetCards, layers: [PlaceLayer, ChatContext, PointLayer, Chips] };
const chips = () => JSON.parse(document.querySelector('output')!.textContent!) as unknown[];
const send = () => {
  let taken!: ReturnType<typeof takeContext>;
  act(() => {
    taken = takeContext(chatKey);
    taken.goes();
  });
  return taken.context!;
};
const tap = async (x: number, y: number) => {
  const mouse = pointer(screen.getByRole('application', { name: 'Point in the game' }), 'mouse');
  mouse.down(x, y);
  mouse.up(x, y);
  await act(async () => {});
};

beforeEach(() => {
  sendsContext(chatKey);
  usePointing.setState({ on: false, points: [], area: undefined, release: undefined });
  localStorage.clear();
  stubAssets();
});
afterEach(() => {
  act(() => stopPointing());
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('in the arena: the game stands still, a thing and a spot get 1 and 2, and Send lets it go on', async () => {
  const editor = openEditor({ slots, chatKey });
  fireEvent.click(screen.getByRole('button', { name: 'Chief' }));
  fireEvent.click(screen.getByRole('application'), { clientX: 200, clientY: 244 });
  await waitFor(() => expect(editor.arena().layout).toHaveLength(1));
  const { id } = editor.arena().layout[0]!;
  const selection = editor.sessionStore.getState().selection;
  const release = vi.fn();
  const pickAt = vi.fn(async () => [{ id, kind: 'entity' as const }]);
  Object.assign(editor.frame, { pickAt, holdPause: vi.fn(() => release) });

  act(() => startPointing((editor.frame as unknown as { holdPause: () => typeof release }).holdPause));
  /* No key moves the selected thing meanwhile. */
  const before = JSON.stringify(editor.arena().layout);
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(JSON.stringify(editor.arena().layout)).toBe(before);
  await tap(200, 244);
  pickAt.mockResolvedValueOnce([]);
  await tap(100, 444);
  expect(chips()).toEqual([
    [1, 'Chief'],
    [2, 'Spot'],
  ]);
  expect(release).not.toHaveBeenCalled();
  const context = send();
  expect(context.pointed).toEqual([
    { mark: 1, canvas: 'arena', id, kind: 'chief' },
    { mark: 2, spot: [2, 0, 3], screen: [0.25, 0.5] },
  ]);
  expect(context).not.toHaveProperty('selected');
  expect(context.names).toMatchObject({ chief: 'Chief' });
  // Pointing is no tool: the selection and the layout are as they were, and the game goes on.
  expect(editor.sessionStore.getState().selection).toEqual(selection);
  expect(editor.arena().layout).toHaveLength(1);
  expect(release).toHaveBeenCalledExactlyOnceWith(true);
  expect(usePointing.getState()).toMatchObject({ on: false, points: [] });
});

it('on a board: a tap on a piece points at that piece, a second tap takes it back, Escape ends it', async () => {
  const crate = (x: number) => ({ asset: CRATE, layer: 'props', pose: { x, y: 0 } });
  stubMap({ objects: { 'crate-1': crate(1), 'crate-2': crate(3) } as never });
  await openScene({ slots, chatKey });
  act(() => selectPieces([pieceOf(present(), 'object:crate-1')!]));
  act(() => startPointing(undefined));
  await tap(...middle(3, 0));
  await wait(50);
  expect(chips()).toEqual([[1, 'Crate']]);
  expect(takeContext(chatKey).context).toMatchObject({
    pointed: [{ mark: 1, canvas: 'scene', id: 'object:crate-2', kind: CRATE }],
  });
  expect(takeContext(chatKey).context).not.toHaveProperty('selected');
  await tap(...middle(3, 0));
  // The selection is back in the message: it has no number.
  expect(chips()).toEqual([[null, 'Crate']]);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(usePointing.getState().on).toBe(false);
});
