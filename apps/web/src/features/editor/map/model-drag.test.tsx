// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SceneDoc } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MapCanvas as MapCanvasComponent, MapPointer } from './MapCanvas';

const canvas = vi.hoisted(() => ({ current: undefined as unknown as Parameters<typeof MapCanvasComponent>[0] }));
const scene: SceneDoc = {
  schemaVersion: 1,
  game: 'game',
  scene: 'drag-test',
  packAdapter: 'models-3d',
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: { wall: { asset: 'wall', layer: 'objects', pose: { x: 4, y: 4 } } },
  hd2d: {},
};

vi.mock('../api', () => ({
  getEditorScene: vi.fn().mockImplementation(async (_gameId: string, sceneId: string) => ({
    rev: 1,
    doc: { ...structuredClone(scene), scene: sceneId },
    sprites: {},
  })),
  saveEditorScene: vi.fn(),
}));
vi.mock('../sfx', () => ({ editorSfx: vi.fn() }));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));
vi.mock('./MapCanvas', () => ({
  MapCanvas: (props: Parameters<typeof MapCanvasComponent>[0]) => {
    canvas.current = props;
    return <div>{props.children}</div>;
  },
}));

import { modelPack } from './model-pack';
import { MapEditor } from './MapEditor';
import { getEditorScene } from '../api';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  canvas.current = undefined as unknown as Parameters<typeof MapCanvasComponent>[0];
  vi.unstubAllGlobals();
});

it('shows model assets immediately when returning from a sprite scene', async () => {
  const model = {
    rev: 1,
    doc: { ...scene, scene: 'cached-model-scene' },
    author: null,
    sprites: {},
    models: { wall: '/wall.glb' },
  };
  const sprite = {
    rev: 1,
    doc: {
      ...scene,
      scene: 'cached-sprite-scene',
      packAdapter: 'smallscaleint',
      layers: { floor: { kind: 'tiles' as const, order: 0 } },
      objects: {},
    },
    author: null,
    sprites: { 'ground-a1': { facings: { E: '/ground.png' } } },
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce(model).mockResolvedValueOnce(sprite).mockResolvedValueOnce(model);
  const view = render(<MapEditor gameId={scene.game} scene={model.doc.scene} />);
  await screen.findByRole('option', { name: 'Wall' });
  view.rerender(<MapEditor gameId={scene.game} scene={sprite.doc.scene} />);
  await screen.findByRole('option', { name: 'Ground a1' });

  view.rerender(<MapEditor gameId={scene.game} scene={model.doc.scene} />);
  expect(await screen.findByRole('option', { name: 'Wall' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Objects', selected: true })).toBeInTheDocument();
});

it.each([
  { packAdapter: 'smallscaleint', preview: { facings: { E: '/ground.png' } } },
  { packAdapter: 'models-3d', preview: { facings: {}, model: '/ground.glb' } },
])('uses the $packAdapter preview for an asset with both formats', async ({ packAdapter, preview }) => {
  const doc: SceneDoc = {
    ...scene,
    scene: `dual-format-${packAdapter}`,
    packAdapter,
    layers: { floor: { kind: 'tiles', order: 0 }, objects: { kind: 'objects', order: 1 } },
    objects: {},
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce({
    rev: 1,
    doc,
    author: null,
    sprites: { 'ground-a1': { facings: { E: '/ground.png' } } },
    models: { 'ground-a1': '/ground.glb' },
  });

  render(<MapEditor gameId={doc.game} scene={doc.scene} />);
  expect(await screen.findByRole('option', { name: 'Ground a1' })).toBeInTheDocument();
  expect(canvas.current.sprites['ground-a1']).toEqual(preview);
});

it('selects a tall model without moving it, and drags from the point where it was grabbed', async () => {
  render(<MapEditor gameId="game" scene="drag-test" />);
  await screen.findByRole('button', { name: 'Saved' });
  const pack = modelPack(scene);
  const center = pack.cellCenter(scene, { x: 4, y: 4 });
  const point = { x: center.x, y: center.y - 64 };
  const start: MapPointer = {
    point,
    cell: pack.cellAt(scene, point),
    pick: { layer: 'objects', cell: '4,4', objectId: 'wall' },
  };
  await act(async () => {
    canvas.current.onPress(start);
    canvas.current.onRelease(start);
  });
  expect(canvas.current.doc.objects.wall!.pose).toEqual({ x: 4, y: 4 });
  expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();

  const dest = pack.cellCenter(scene, { x: 5, y: 4 });
  const draggedPoint = { x: point.x + dest.x - center.x, y: point.y + dest.y - center.y };
  const end: MapPointer = { point: draggedPoint, cell: pack.cellAt(scene, draggedPoint) };
  await act(async () => {
    canvas.current.onPress(start);
    canvas.current.onDrag(end);
    canvas.current.onRelease(start);
  });
  expect(canvas.current.doc.objects.wall!.pose).toEqual({ x: 4, y: 4 });
  await act(async () => {
    canvas.current.onPress(start);
    canvas.current.onDrag(end);
    canvas.current.onRelease(end);
  });
  expect(canvas.current.doc.objects.wall!.pose).toEqual({ x: 5, y: 4 });
});

it('previews an elevated model at the same height where it will land', async () => {
  const doc: SceneDoc = {
    ...scene,
    scene: 'drag-elevated-model',
    objects: { wall: { ...scene.objects.wall!, pose: { x: 4, y: 4, elevation: 2 }, rotation: 45 } },
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce({ rev: 1, doc, author: null, sprites: {} });
  render(<MapEditor gameId={doc.game} scene={doc.scene} />);
  await screen.findByRole('button', { name: 'Saved' });

  const pack = modelPack(doc);
  const { center: point } = pack.draw(doc)[0]!;
  const dest = { x: 5, y: 4 };
  const ground = pack.cellCenter(doc, dest);
  const heightOffset = point.y - pack.cellCenter(doc, { x: 4, y: 4 }).y;
  const end = { point: { x: ground.x, y: ground.y + heightOffset } };
  await act(async () => {
    canvas.current.onPress({ point, pick: { layer: 'objects', cell: '4,4', objectId: 'wall' } });
    canvas.current.onDrag(end);
  });
  expect(canvas.current.ghost).toMatchObject({ cell: dest, rotation: 45, offsetY: heightOffset });

  await act(async () => canvas.current.onRelease(end));
  expect(pack.draw(canvas.current.doc)[0]!.center).toEqual(end.point);
});

it('does not paint a sprite into an objects layer', async () => {
  const doc: SceneDoc = {
    ...scene,
    scene: 'sprite-object-layer',
    packAdapter: 'smallscaleint',
    layers: { decor: { kind: 'objects', order: 0 } },
    objects: {},
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce({
    rev: 1,
    doc,
    author: null,
    sprites: { 'stone-a1': { facings: { E: '/stone.png' } } },
  });
  render(<MapEditor gameId={doc.game} scene={doc.scene} />);
  await screen.findByRole('button', { name: 'Saved' });
  fireEvent.click(screen.getByRole('tab', { name: 'Decor' }));
  fireEvent.click(screen.getByRole('option', { name: 'Stone a1' }));

  const cell = { x: 1, y: 1 };
  const at = { cell, point: canvas.current.pack.cellCenter(doc, cell) };
  await act(async () => {
    canvas.current.onPress(at);
    canvas.current.onRelease(at);
  });
  expect(canvas.current.doc.objects).toEqual({});
  expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();
});

it('copies a selected model beside its restored position after undoing a move', async () => {
  render(<MapEditor gameId="game" scene="undo-model-move" />);
  await screen.findByRole('button', { name: 'Saved' });
  const pack = modelPack(scene);
  const start = { x: 4, y: 4 };
  const end = { x: 8, y: 8 };
  await act(async () => {
    canvas.current.onPress({
      point: pack.cellCenter(scene, start),
      cell: start,
      pick: { layer: 'objects', cell: '4,4', objectId: 'wall' },
    });
    canvas.current.onRelease({ point: pack.cellCenter(scene, end), cell: end });
  });
  expect(canvas.current.doc.objects.wall!.pose).toEqual(end);

  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(canvas.current.selected).toEqual([{ layer: 'objects', cell: '4,4', objectId: 'wall' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));

  expect(canvas.current.doc.objects.wall!.pose).toEqual(start);
  expect(Object.values(canvas.current.doc.objects).map(({ pose }) => pose)).toEqual([start, { x: 3, y: 3 }]);
});

async function openEraseTool(doc: SceneDoc) {
  vi.mocked(getEditorScene).mockResolvedValueOnce({ rev: 1, doc, author: null, sprites: {} });
  render(<MapEditor gameId={doc.game} scene={doc.scene} />);
  await screen.findByRole('button', { name: 'Saved' });
  fireEvent.click(screen.getByRole('button', { name: 'Erase' }));
}

it('erases the visible part of a model that extends beyond the map footprint', async () => {
  const doc: SceneDoc = {
    ...scene,
    scene: 'erase-outside-map',
    bounds: { width: 8, height: 8 },
    objects: { wall: { asset: 'wall', layer: 'objects', pose: { x: 0, y: 0 } } },
  };
  await openEraseTool(doc);
  const pack = modelPack(doc);
  const center = pack.cellCenter(doc, { x: 0, y: 0 });
  const point = { x: center.x, y: center.y - 64 };
  expect(pack.cellAt(doc, point)).toBeUndefined();
  const at = { point, pick: { layer: 'objects', cell: '0,0', objectId: 'wall' } };
  await act(async () => {
    expect(canvas.current.onPress(at)).toBe('drag');
    canvas.current.onRelease(at);
  });
  expect(canvas.current.doc.objects).toEqual({});
});

it('erases different models along one stroke within the same ground cell', async () => {
  const cell = { x: 4, y: 4 };
  const doc: SceneDoc = {
    ...scene,
    scene: 'erase-stacked-models',
    objects: { ...scene.objects, chest: { asset: 'chest', layer: 'objects', pose: cell } },
  };
  await openEraseTool(doc);
  const pack = modelPack(doc);
  const point = pack.cellCenter(doc, cell);
  const wall = { point, cell, pick: { layer: 'objects', cell: '4,4', objectId: 'wall' } };
  const chest = { point: { ...point, x: point.x + 8 }, cell, pick: { ...wall.pick, objectId: 'chest' } };
  await act(async () => {
    canvas.current.onPress(wall);
    canvas.current.onDrag(chest);
    canvas.current.onRelease(chest);
  });
  expect(canvas.current.doc.objects).toEqual({});
});
