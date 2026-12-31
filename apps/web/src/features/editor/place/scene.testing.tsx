import { act, screen, waitFor, within } from '@testing-library/react';
import { expect, vi } from 'vitest';

import type { EditorCategory, SceneDoc } from '@ogm/contracts/browser';

import { pagePoint, useOpenMap } from '../map/open-map';
import { sceneWork } from '../scenes/scene-work';
import { pointer } from '../tools/tools.testing';
import { openEditor, stubAssets } from './place.testing';

export const FLOOR = 't1:dungeon/floor@1';
export const CRATE = 't1:dungeon/crate@1';
/** Map scenes with floors that the brush paints, and props. */
export const mapCategory: EditorCategory = {
  id: 'map',
  label: 'Map',
  icon: 'map-folded',
  canvas: 'scene',
  subcategories: [
    {
      id: 'floors',
      label: 'Floors',
      kind: 'assets',
      brush: true,
      items: [
        { id: 'floor', label: 'Floor', asset: FLOOR },
        { id: 'rug', label: 'Rug', asset: 't1:dungeon/rug@1' },
        { id: 'mark', label: 'Mark' },
      ],
    },
    { id: 'props', label: 'Props', kind: 'assets', items: [{ id: 'crate', label: 'Crate', asset: CRATE }] },
  ],
};

/** The page as large as `openEditor`'s stage, and a scene with what is `drawn` in it. For beforeEach. */
export function stubMap(drawn?: Partial<SceneDoc>) {
  localStorage.clear();
  // Placed things fold a phone's tools, unless the creator wants them open.
  localStorage.setItem('ogm.editor.nav.game', '{"portrait":{"tools":false}}');
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 44, 400, 800));
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  stubAssets({ models: { [FLOOR]: '/floor.glb', [CRATE]: '/crate.glb' }, ...(drawn && { drawn }) });
}

export const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
export const button = (name: string) => screen.getByRole('button', { name });
export const canvas = () => screen.getByLabelText('Map', { selector: 'canvas' });
/** A button of the map editor itself. */
export const ofMap = (name: string) =>
  within(document.querySelector<HTMLElement>('.map-editor')!).getByRole('button', { name });
/** The middle of a cell on the page. The panel covers those whose x and y add up to more than 4. */
export const middle = (x: number, y: number): [number, number] => {
  const { map } = useOpenMap.getState();
  const at = pagePoint(map!, map!.pack.cellCenter(present(), { x, y }));
  return [at.x, at.y];
};

/* What is drawn stays for as long as the page lives, so every test has a scene of its own. */
let scene = '';
let scenes = 0;
export const drawing = () => sceneWork('game', scene).drawing!;
export const present = () => drawing().history.present;
/** Each piece of the scene as `asset x,y`. */
export const pieces = () =>
  Object.values(present().objects)
    .map(({ asset, pose }) => `${/\/(\w+)@/.exec(asset)![1]} ${pose.x},${pose.y}`)
    .sort();
export async function openScene(props: Parameters<typeof openEditor>[0] = {}) {
  scene = `room-${(scenes += 1)}`;
  const editor = openEditor({ categories: [mapCategory], scene, ...props });
  await waitFor(() => expect(useOpenMap.getState().map).toBeDefined());
  return editor;
}
/** Clicks a cell, or drags over the map from it. */
export async function press(...cells: [number, number][]) {
  const mouse = pointer(canvas(), 'mouse');
  mouse.down(...middle(...cells[0]!));
  for (const cell of cells.slice(1)) mouse.move(...middle(...cell));
  mouse.up(...middle(...cells.at(-1)!));
  await wait(50);
}
