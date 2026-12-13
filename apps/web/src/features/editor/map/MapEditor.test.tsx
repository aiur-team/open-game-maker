// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SceneDoc } from '@ogm/contracts/browser';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({
  getEditorScene: vi.fn().mockResolvedValue({
    rev: 1,
    author: null,
    doc: {
      game: 'game',
      scene: 'cellar',
      layers: { floor: { kind: 'tiles', order: 0 }, decor: { kind: 'tiles', order: 1 } },
    },
    sprites: { stone: { facings: { E: '/stone.png' } } },
  }),
  saveEditorScene: vi.fn(),
}));
const canvas = vi.hoisted(() => ({
  current: undefined as undefined | { onPress(pointer: unknown): void; onRelease(pointer: unknown): void },
}));
vi.mock('./MapCanvas', () => ({
  MapCanvas: (props: { children?: ReactNode; onPress(pointer: unknown): void; onRelease(pointer: unknown): void }) => {
    canvas.current = props;
    return <div className="map-canvas">{props.children}</div>;
  },
}));
vi.mock('./pack', () => ({
  packFor: () => ({ groups: ['floor'], layerFor: () => 'floor', adapter: { facings: () => ['E'] } }),
  assetLabels: (assets: string[]) => new Map(assets.map((asset) => [asset, asset])),
}));
import { MapEditor } from './MapEditor';
import { getEditorScene, saveEditorScene } from '../api';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('sends and saves a painted scene even if the editor closes while the save is in flight', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const doc = {
    schemaVersion: 1 as const,
    game: 'game-slug',
    scene: 'room',
    packAdapter: 'test',
    layers: { floor: { kind: 'tiles' as const, order: 0 } },
    objects: {},
    hd2d: {},
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce({
    rev: 1,
    author: null,
    doc,
    sprites: { stone: { facings: { E: '/stone.png' } } },
  });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(saveEditorScene).mockImplementationOnce(async (_game, _scene, body) => {
    await pending;
    return { rev: 2, doc: body.doc, saved: true };
  });
  const apply = vi.fn();
  const mounted = render(<MapEditor gameId="live-game" scene="room" onLiveScene={apply} />);
  fireEvent.click(await screen.findByRole('option', { name: 'stone' }));
  const pointer = { point: { x: 0, y: 0 }, cell: { x: 1, y: 2 } };
  act(() => {
    canvas.current!.onPress(pointer);
    canvas.current!.onRelease(pointer);
  });
  await waitFor(() =>
    expect(saveEditorScene).toHaveBeenCalledWith(
      'live-game',
      'room',
      expect.objectContaining({
        baseRev: 1,
        doc: expect.objectContaining({
          layers: { floor: { kind: 'tiles', order: 0, tiles: { '1,2': { asset: 'stone', facing: 'E' } } } },
        }),
      }),
      expect.any(AbortSignal),
    ),
  );
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({
        layers: expect.objectContaining({
          floor: expect.objectContaining({ tiles: { '1,2': { asset: 'stone', facing: 'E' } } }),
        }),
      }),
    ),
  );
  mounted.unmount();
  await act(async () => {
    finish();
    await pending;
  });
  let finishOpen!: (value: Awaited<ReturnType<typeof getEditorScene>>) => void;
  vi.mocked(getEditorScene).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOpen = resolve;
      }),
  );
  const registerFlush = vi.fn<(flush: (() => Promise<SceneDoc | null | undefined>) | undefined) => void>();
  apply.mockClear();
  render(<MapEditor gameId="live-game" scene="room" onLiveScene={apply} registerFlush={registerFlush} />);
  await screen.findByRole('button', { name: 'Saved' });
  await act(async () =>
    finishOpen({ rev: 1, author: null, doc, sprites: { stone: { facings: { E: '/stone.png' } } } }),
  );
  expect(apply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      layers: expect.objectContaining({
        floor: expect.objectContaining({ tiles: { '1,2': { asset: 'stone', facing: 'E' } } }),
      }),
    }),
  );
  await expect(registerFlush.mock.lastCall?.[0]!()).resolves.toEqual(apply.mock.lastCall?.[0]);
});

it('preserves an undone paint when reopening a scene after its save acknowledgement was lost', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const doc: SceneDoc = {
    schemaVersion: 1,
    game: 'undo-game',
    scene: 'room',
    packAdapter: 'test',
    layers: { floor: { kind: 'tiles', order: 0 } },
    objects: {},
    hd2d: {},
  };
  const sprites = { stone: { facings: { E: '/stone.png' } } };
  vi.mocked(getEditorScene).mockResolvedValueOnce({ rev: 1, author: null, doc, sprites });
  let loseReply!: (error: Error) => void;
  vi.mocked(saveEditorScene)
    .mockReset()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => (loseReply = reject)));
  const registerFlush = vi.fn<(flush: (() => Promise<SceneDoc | null | undefined>) | undefined) => void>();
  const map = <MapEditor gameId="undo-game" scene="room" onLiveScene={vi.fn()} registerFlush={registerFlush} />;
  const mounted = render(map);
  fireEvent.click(await screen.findByRole('option', { name: 'stone' }));
  const pointer = { point: { x: 0, y: 0 }, cell: { x: 1, y: 2 } };
  act(() => {
    canvas.current!.onPress(pointer);
    canvas.current!.onRelease(pointer);
  });
  await waitFor(() => expect(saveEditorScene).toHaveBeenCalledTimes(1));
  const painted = vi.mocked(saveEditorScene).mock.calls[0]![2].doc;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => loseReply(new TypeError('connection lost')));
  mounted.unmount();

  vi.mocked(getEditorScene).mockResolvedValueOnce({ rev: 2, author: null, doc: painted, sprites });
  vi.mocked(saveEditorScene)
    .mockResolvedValueOnce({ rev: 2, doc: painted, saved: false })
    .mockImplementationOnce(async (_game, _scene, body) => ({ rev: 3, doc: body.doc, saved: true }));
  await act(async () => void render(map));
  const flush = registerFlush.mock.lastCall?.[0];
  expect(flush).toBeTypeOf('function');

  let saved: SceneDoc | null | undefined;
  await act(async () => {
    saved = await flush!();
  });
  expect(saveEditorScene).toHaveBeenCalledTimes(3);
  expect(vi.mocked(saveEditorScene).mock.calls[2]![2].baseRev).toBe(2);
  expect(saved?.layers.floor?.tiles).toEqual({});
});

it('preserves a concurrently merged tile through an active stroke and undo', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const doc = {
    schemaVersion: 1 as const,
    game: 'merge-game',
    scene: 'room',
    packAdapter: 'test',
    layers: { floor: { kind: 'tiles' as const, order: 0 } },
    objects: {},
    hd2d: {},
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce({
    rev: 1,
    author: null,
    doc,
    sprites: { stone: { facings: { E: '/stone.png' } } },
  });
  let finish!: (result: Awaited<ReturnType<typeof saveEditorScene>>) => void;
  vi.mocked(saveEditorScene)
    .mockReset()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockImplementation(async (_game, _scene, body) => ({ rev: body.baseRev + 1, doc: body.doc, saved: true }));
  const registerFlush = vi.fn<(flush: (() => Promise<SceneDoc | null | undefined>) | undefined) => void>();
  render(<MapEditor gameId="merge-game" scene="room" onLiveScene={vi.fn()} registerFlush={registerFlush} />);
  fireEvent.click(await screen.findByRole('option', { name: 'stone' }));
  const a = { point: { x: 0, y: 0 }, cell: { x: 1, y: 2 } };
  const c = { point: { x: 0, y: 0 }, cell: { x: 2, y: 2 } };
  act(() => {
    canvas.current!.onPress(a);
    canvas.current!.onRelease(a);
  });
  await waitFor(() => expect(saveEditorScene).toHaveBeenCalledTimes(1));
  act(() => canvas.current!.onPress(c));
  const first = vi.mocked(saveEditorScene).mock.calls[0]![2].doc;
  const merged = {
    ...first,
    layers: {
      floor: {
        ...first.layers.floor!,
        tiles: { ...first.layers.floor!.tiles, '8,8': { asset: 'agent', facing: 'E' } },
      },
    },
  };
  const flush = registerFlush.mock.lastCall?.[0];
  expect(flush).toBeTypeOf('function');
  await act(async () => {
    const paintedCanvas = canvas.current!;
    const saving = flush!();
    finish({ rev: 2, doc: merged, saved: true });
    await saving;
    expect(canvas.current).toBe(paintedCanvas);
    paintedCanvas.onRelease(c);
  });
  await waitFor(() => expect(saveEditorScene).toHaveBeenCalledTimes(2));
  const nextWrite = vi.mocked(saveEditorScene).mock.calls[1]![2];
  expect(nextWrite.baseRev).toBe(2);
  expect(nextWrite.doc.layers.floor!.tiles).toMatchObject({
    '1,2': { asset: 'stone' },
    '2,2': { asset: 'stone' },
    '8,8': { asset: 'agent' },
  });
  await screen.findByRole('button', { name: 'Saved' });
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(saveEditorScene).toHaveBeenCalledTimes(3));
  expect(vi.mocked(saveEditorScene).mock.calls[2]![2].doc.layers.floor!.tiles).toMatchObject({
    '1,2': { asset: 'stone' },
    '8,8': { asset: 'agent' },
  });
  expect(vi.mocked(saveEditorScene).mock.calls[2]![2].doc.layers.floor!.tiles).not.toHaveProperty('2,2');
});

it('does not save a queued edit after the initiating session loses access', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const doc = {
    schemaVersion: 1 as const,
    game: 'scope-game',
    scene: 'room',
    packAdapter: 'test',
    layers: { floor: { kind: 'tiles' as const, order: 0 } },
    objects: {},
    hd2d: {},
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce({
    rev: 1,
    author: null,
    doc,
    sprites: { stone: { facings: { E: '/stone.png' } } },
  });
  let finish!: (result: Awaited<ReturnType<typeof saveEditorScene>>) => void;
  vi.mocked(saveEditorScene)
    .mockReset()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockImplementation(async (_game, _scene, body) => ({ rev: body.baseRev + 1, doc: body.doc, saved: true }));
  let allowed = true;
  render(
    <MapEditor
      gameId="scope-game"
      scene="room"
      sessionKey="session-a"
      canWrite={() => allowed}
      onLiveScene={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('option', { name: 'stone' }));
  const a = { point: { x: 0, y: 0 }, cell: { x: 1, y: 2 } };
  const b = { point: { x: 0, y: 0 }, cell: { x: 2, y: 2 } };
  act(() => {
    canvas.current!.onPress(a);
    canvas.current!.onRelease(a);
  });
  await waitFor(() => expect(saveEditorScene).toHaveBeenCalledTimes(1));
  act(() => {
    canvas.current!.onPress(b);
    canvas.current!.onRelease(b);
  });
  allowed = false;
  const first = vi.mocked(saveEditorScene).mock.calls[0]![2].doc;
  await act(async () => finish({ rev: 2, doc: first, saved: true }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(saveEditorScene).toHaveBeenCalledTimes(1);
});

it('does not block play for a scenario without a saved scene document', async () => {
  vi.mocked(getEditorScene).mockRejectedValueOnce(new Error('scene not found'));
  const registerFlush = vi.fn();
  const view = render(
    <MapEditor gameId="scenario-game" scene="scenario" onLiveScene={vi.fn()} registerFlush={registerFlush} />,
  );
  await waitFor(() => expect(getEditorScene).toHaveBeenCalledWith('scenario-game', 'scenario'));
  await waitFor(() => expect(view.container).toBeEmptyDOMElement());
  expect(registerFlush).not.toHaveBeenCalledWith(expect.any(Function));
});

it('opens a clean scene without applying it to the running game', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const onLiveScene = vi.fn();
  const registerFlush = vi.fn<(flush: (() => Promise<SceneDoc | null | undefined>) | undefined) => void>();
  render(<MapEditor gameId="clean-scene" scene="cellar" onLiveScene={onLiveScene} registerFlush={registerFlush} />);

  await screen.findByRole('button', { name: 'Saved' });
  await waitFor(() => expect(registerFlush.mock.lastCall?.[0]).toBeTypeOf('function'));
  const flush = registerFlush.mock.lastCall?.[0];
  await expect(flush!()).resolves.toBeNull();
  expect(onLiveScene).not.toHaveBeenCalled();
});

it('builds the map maker chrome from the UI library', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const { container } = render(<MapEditor gameId="game" scene="cellar" />);

  const undo = await screen.findByRole('button', { name: 'Undo' });
  for (const name of ['Undo', 'Redo', 'Saved', 'Select and move', 'Paint', 'Erase', 'Layers']) {
    expect(screen.getByRole('button', { name })).toHaveClass('ogm-glass-orb');
  }
  expect(undo.parentElement).toHaveClass('ogm-glass-pane', 'map-pill');
  expect(screen.getByRole('toolbar', { name: 'Tools' })).toHaveClass('ogm-glass-pane');
  expect(container.querySelector('.map-tray')).toHaveClass('ogm-glass-pane');
  expect(screen.getByRole('button', { name: 'Select and move' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Saved' })).not.toHaveClass('ogm-tone-go');

  fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
  const layers = screen.getByRole('list', { name: 'Layers' });
  for (const row of layers.querySelectorAll('button')) {
    expect(row).toHaveClass('ogm-glass-menu-item');
    expect(row).toHaveAttribute('aria-pressed', 'true');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Floor' }));
  expect(screen.getByRole('button', { name: 'Floor' })).toHaveAttribute('aria-pressed', 'false');
});
