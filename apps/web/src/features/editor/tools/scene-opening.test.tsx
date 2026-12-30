import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SceneDoc } from '@ogm/contracts/browser';

import { useOpenMap } from '../map/open-map';
import { AssetCards } from '../place/AssetCards';
import { button, FLOOR, mapCategory, middle, openScene, stubMap } from '../place/scene.testing';
import { Canvas } from './Canvas';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

const room: Partial<SceneDoc> = {
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: { floor: { asset: FLOOR, layer: 'objects', pose: { x: 1, y: 1 } } },
};
const open = (props: Parameters<typeof openScene>[0] = {}) =>
  openScene({ slots: { assets: AssetCards, canvas: Canvas }, ...props });

beforeEach(() => stubMap(room));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens a scene for the panel that is open then, and no other panel or play moves it', async () => {
  const view = () => useOpenMap.getState().map!.view;
  const settled = () => waitFor(() => expect(useOpenMap.getState().tools).toBeDefined());
  const scenes = { id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Rooms' } } as const;
  const editor = await open({
    categories: [{ ...mapCategory, subcategories: [scenes, ...mapCategory.subcategories] }],
  });
  await settled();
  const [high, cell] = [view(), middle(1, 1)[1]];
  fireEvent.click(button('Floors'));
  expect(view()).toEqual(high);
  editor.play(true);
  expect(useOpenMap.getState().tools).toBeUndefined();
  editor.play(false);
  await settled();
  expect(view()).toEqual(high);
  editor.unmount();

  /* The panel with a row of cards is low, and leaves the scene more room. */
  await open();
  await settled();
  expect(middle(1, 1)[1]).toBeGreaterThan(cell + 60);
});

it('opens an empty scene for its first card, also behind the tall panel', async () => {
  const scenes = { id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Rooms' } } as const;
  const tops: number[] = [];
  for (const more of [[scenes], []]) {
    stubMap({ ...room, objects: {} });
    const editor = await open({
      categories: [{ ...mapCategory, subcategories: [...more, ...mapCategory.subcategories] }],
    });
    await waitFor(() => expect(useOpenMap.getState().tools).toBeDefined());
    tops.push(middle(1, 1)[1]);
    editor.unmount();
  }
  expect(tops[0]).toBe(tops[1]);
});
