// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SceneDoc } from '@ogm/contracts/browser';
import { MapCanvas, type MapPointer } from './MapCanvas';
import type { MapPack } from './pack';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('places selected actions above the elevated sprite, not the ground cell', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const doc = { game: 'game', scene: 'scene' } as SceneDoc;
  let elevation = 0;
  const pack = {
    extent: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    cellCenter: () => ({ x: 200, y: 200 }),
    draw: () => [
      {
        unit: 'tile:decor:1,1',
        asset: 'post',
        facing: 'E',
        center: { x: 200, y: 200 - elevation },
        anchorY: 208,
        scale: 0.4,
      },
    ],
  } as unknown as MapPack;
  const canvas = () => (
    <MapCanvas
      doc={doc}
      pack={pack}
      sprites={{}}
      selected={[{ layer: 'decor', cell: '1,1' }]}
      inset={{ top: 0, bottom: 0 }}
      onPress={() => 'pan'}
      onDrag={() => {}}
      onRelease={() => {}}
      onCancel={() => {}}
      onHover={() => {}}
    >
      <button>Actions</button>
    </MapCanvas>
  );
  const result = render(canvas());
  const handle = screen.getByRole('button', { name: 'Actions' }).parentElement!;
  const initial = parseFloat(handle.style.top);
  elevation = 32;
  result.rerender(canvas());
  expect(parseFloat(handle.style.top)).toBeCloseTo(initial - 32 * 0.94);
});

it('fits the map between the bars, and into its least height where they leave none', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(424);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const pack = { extent: () => ({ left: 0, top: 0, width: 400, height: 200 }), draw: () => [] } as unknown as MapPack;
  const none = () => {};
  const canvas = (inset: Parameters<typeof MapCanvas>[0]['inset']) => (
    <MapCanvas
      {...{ pack, inset, doc: { game: 'game', scene: 'scene' } as SceneDoc, sprites: {}, onPress: () => 'pan' }}
      {...{ onDrag: none, onRelease: none, onCancel: none, onHover: none }}
    />
  );
  const { rerender } = render(canvas({ top: 100, bottom: 100 }));
  const view = () => screen.getByLabelText('Map').getAttribute('data-view');
  // As wide as the screen, in the middle of what is left.
  expect(view()).toBe('1 12 250');
  rerender(canvas({ top: 100, bottom: 100, left: 200 }));
  expect(view()).toBe('0.5 212 300');
  rerender(canvas({ top: 200, bottom: 400, least: 200 }));
  expect(view()).toBe('1 12 212');
});

it('takes a tap to where it was let go, and pans or pinches when it was none', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const pack = {
    extent: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    cellAt: () => ({ x: 1, y: 1 }),
    draw: () => [],
  } as unknown as MapPack;
  const on = { onRelease: vi.fn(), onCancel: vi.fn(), onDrag: vi.fn(), onHover: vi.fn() };
  render(
    <MapCanvas
      doc={{ game: 'game', scene: 'scene', layers: {} } as SceneDoc}
      pack={pack}
      sprites={{}}
      inset={{ top: 0, bottom: 0 }}
      onPress={() => 'tap'}
      {...on}
    />,
  );
  const map = screen.getByLabelText('Map');
  const [scale, x, y] = map.dataset.view!.split(' ').map(Number) as [number, number, number];
  const at = (clientX: number, clientY: number) => ({ clientX, clientY });
  fireEvent.pointerDown(map, at(100, 100));
  fireEvent.pointerMove(map, at(103, 104));
  fireEvent.pointerUp(map, at(103, 104));
  expect(on.onRelease).toHaveBeenCalledTimes(1);
  expect(on.onRelease.mock.lastCall![0].point.x).toBeCloseTo((103 - x) / scale);
  expect(on.onHover).not.toHaveBeenCalled();

  fireEvent.pointerDown(map, at(100, 100));
  fireEvent.pointerMove(map, at(106, 100));
  expect(on.onHover).toHaveBeenLastCalledWith(undefined);
  fireEvent.pointerMove(map, at(120, 90));
  fireEvent.pointerUp(map, at(120, 90));
  expect(map.dataset.view).toBe(`${scale} ${x + 20} ${y - 10}`);
  expect(on.onRelease).toHaveBeenCalledTimes(1);
  expect(on.onDrag).not.toHaveBeenCalled();
  expect(on.onCancel).not.toHaveBeenCalled();
});

it('picks model previews or their placeholders in front-to-back order', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal(
    'Image',
    class {
      complete = true;
      naturalWidth = 64;
      naturalHeight = 64;
      addEventListener() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  let opaque = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform() {},
    clearRect() {},
    drawImage() {},
    beginPath() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(opaque ? 255 : 0) }),
  } as unknown as CanvasRenderingContext2D);
  const doc = { game: 'game', scene: 'scene', layers: {} } as SceneDoc;
  const tree = {
    unit: 'object:tree',
    layer: 'objects',
    cell: '1,1',
    x: 1,
    y: 1,
    asset: 'tree',
    facing: 'E',
    center: { x: 200, y: 200 },
    anchorY: 32,
  };
  let covered = false;
  const pack = {
    extent: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    cellCenter: () => ({ x: 200, y: 200 }),
    cellAt: () => ({ x: 1, y: 1 }),
    draw: () => (covered ? [tree, { ...tree, unit: 'object:wall', asset: 'wall' }] : [tree]),
  } as unknown as MapPack;
  const onPress = vi.fn<(pointer: MapPointer) => 'pan'>(() => 'pan');
  const canvas = (url?: string) => (
    <MapCanvas
      doc={doc}
      pack={pack}
      sprites={url ? { tree: { facings: { E: url } } } : {}}
      inset={{ top: 0, bottom: 0 }}
      onPress={onPress}
      onDrag={() => {}}
      onRelease={() => {}}
      onCancel={() => {}}
      onHover={() => {}}
    />
  );
  const view = render(canvas('/transparent-tree.png'));
  fireEvent.pointerDown(screen.getByLabelText('Map'), { clientX: 200, clientY: 200 });
  expect(onPress.mock.lastCall?.[0]?.pick).toBeUndefined();
  view.rerender(canvas());
  fireEvent.pointerDown(screen.getByLabelText('Map'), { clientX: 200, clientY: 200 });
  expect(onPress.mock.lastCall?.[0]?.pick).toEqual({ layer: 'objects', cell: '1,1', objectId: 'tree' });

  opaque = true;
  view.rerender(canvas('/solid-tree.png'));
  fireEvent.pointerDown(screen.getByLabelText('Map'), { clientX: 200, clientY: 200 });
  expect(onPress.mock.lastCall?.[0]?.pick).toEqual({ layer: 'objects', cell: '1,1', objectId: 'tree' });

  covered = true;
  view.rerender(canvas('/solid-tree.png'));
  fireEvent.pointerDown(screen.getByLabelText('Map'), { clientX: 200, clientY: 200 });
  expect(onPress.mock.lastCall?.[0]?.pick).toEqual({ layer: 'objects', cell: '1,1', objectId: 'wall' });
});
