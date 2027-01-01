import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SceneDoc } from '@ogm/contracts/browser';

const shell = vi.hoisted(() => ({ current: {} as object }));
const getEditorScene = vi.hoisted(() => vi.fn());
vi.mock('../shell', () => ({ useEditorShell: () => shell.current }));
vi.mock('../api', async (actual) => ({ ...(await actual<object>()), getEditorScene }));

import { record, undo } from '../map/edit';
import { readScene, sceneWork, setSceneDrawing } from '../scenes/scene-work';
import LastTrail from './canvas.trail';

const doc = (scene: string): SceneDoc => ({
  ...{ schemaVersion: 1, game: 'game', scene, packAdapter: 'models-3d', hd2d: {}, layers: {}, objects: {} },
});
/* A walk through a room and a lap of a track are both only points. */
const walk = [
  [0, 3],
  [1.2, 3.1],
] as const;
const lap = [
  [0, 0],
  [9.5, 0],
  [9.5, 4],
  [0, 0],
] as const;
const sceneTrail = vi.fn();
const trail = (scene = 'hall') => sceneWork('game', scene).trail;

function open() {
  const look = (playing: boolean, scene = 'hall') => {
    const frame = { supports: (name: string) => name === 'trail', sceneTrail };
    shell.current = { ...{ gameId: 'game', scene, playing }, editor: { frame } };
    return <LastTrail />;
  };
  const view = render(look(false));
  return (playing: boolean, scene?: string) => act(async () => view.rerender(look(playing, scene)));
}

beforeEach(async () => {
  getEditorScene.mockImplementation(async (_: string, scene: string) => ({ rev: 1, doc: doc(scene), sprites: {} }));
  await readScene('game', 'hall');
});
afterEach(() => {
  cleanup();
  sceneTrail.mockReset();
});

it('shows the way after a try until the first change, and Undo does not bring it back', async () => {
  sceneTrail.mockResolvedValue({ scene: 'hall', points: walk });
  const show = open();
  expect(sceneTrail).not.toHaveBeenCalled();
  await show(true);
  await show(false);
  expect(trail()).toEqual(walk);

  const { drawing } = sceneWork('game', 'hall');
  setSceneDrawing('game', 'hall', { ...drawing!, history: record(drawing!.history, { ...doc('hall') }) });
  expect(trail()).toBeUndefined();
  setSceneDrawing('game', 'hall', { ...drawing!, history: undo(sceneWork('game', 'hall').drawing!.history) });
  expect(trail()).toBeUndefined();
});

it('ends with the next try and when another scene opens', async () => {
  sceneTrail.mockResolvedValue({ scene: 'hall', points: lap });
  const show = open();
  await show(true);
  await show(false);
  expect(trail()).toEqual(lap);
  await show(true);
  expect(trail()).toBeUndefined();
  await show(false);
  expect(trail()).toEqual(lap);
  await show(false, 'bridge');
  expect(trail()).toBeUndefined();
});

it('drops the way through another scene', async () => {
  sceneTrail.mockResolvedValue({ scene: 'bridge', points: walk });
  const show = open();
  await show(true);
  await show(false);
  expect(trail()).toBeUndefined();
  expect(trail('bridge')).toBeUndefined();
});
