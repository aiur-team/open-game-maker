// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { SceneDoc } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useSearchParams } from 'react-router';
import { ApiError } from '../../../lib/api/client';
import type { EditorScene } from '../api';

const { getEditorScene, getEditorScenes, saveEditorScene } = vi.hoisted(() => ({
  getEditorScene: vi.fn(),
  getEditorScenes: vi.fn(),
  saveEditorScene: vi.fn(),
}));
const canvas = vi.hoisted(() => ({
  current: undefined as undefined | { onPress(pointer: unknown): void; onRelease(pointer: unknown): void },
}));
const thumbnailCalls = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ getEditorScene, getEditorScenes, saveEditorScene }));
vi.mock('./map-palette', async (load) => {
  const original = await load<typeof import('./map-palette')>();
  return {
    ...original,
    spriteThumbnail: (...args: Parameters<typeof original.spriteThumbnail>) => {
      thumbnailCalls();
      return original.spriteThumbnail(...args);
    },
  };
});

vi.mock('./MapCanvas', () => ({
  MapCanvas: ({
    doc,
    children,
    onPress,
    onRelease,
    onHover,
    inset,
  }: ComponentProps<typeof import('./MapCanvas').MapCanvas>) => {
    canvas.current = { onPress, onRelease };
    return (
      <div
        className="map-canvas"
        data-testid="map-canvas"
        data-right-inset={inset.right}
        onMouseMove={(event) => {
          const cell = { x: Math.floor(event.clientX / 2), y: 0 };
          onHover({ point: cell, cell });
        }}
      >
        {[0, 1, 2].map((x) => {
          const cell = { x, y: 0 };
          const key = `${x},0`;
          const pick = doc.layers.floor?.tiles?.[key] ? { layer: 'floor', cell: key } : undefined;
          const at = { point: cell, cell, pick };
          return (
            <button
              key={x}
              onPointerDown={() => onPress(at)}
              onPointerUp={() => onRelease(at)}
              onClick={() => {
                onPress(at);
                onRelease(at);
              }}
            >
              Paint cell {x}
            </button>
          );
        })}
        {children}
      </div>
    );
  },
}));
vi.mock('../sfx', () => ({ editorSfx: vi.fn() }));
vi.mock('./pack', () => ({
  packFor: () => ({ groups: ['floor'], layerFor: () => 'floor', adapter: { facings: () => ['E'] } }),
  assetLabels: (assets: string[]) => new Map(assets.map((asset) => [asset, asset])),
}));
import { MapEditor } from './MapEditor';
import { SceneStrip } from '../scenes/SceneStrip';
import { useMapNavigation } from './use-map-navigation';

const opened: EditorScene = {
  rev: 1,
  author: 'kevin',
  doc: {
    schemaVersion: 1,
    game: 'game',
    scene: 'cellar',
    packAdapter: 'smallscaleint',
    layers: { floor: { kind: 'tiles', order: 0 }, decor: { kind: 'tiles', order: 1 } },
    objects: {},
    hd2d: {},
  },
  sprites: { stone: { facings: { E: '/stone.png' } } },
};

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
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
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
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save map' })).toHaveAttribute('data-unchanged', 'true'),
  );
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
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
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
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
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
    // The gesture can release through the callback it captured before the save completed.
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
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save map' })).toHaveAttribute('data-unchanged', 'true'),
  );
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
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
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

  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save map' })).toHaveAttribute('data-unchanged', 'true'),
  );
  await waitFor(() => expect(registerFlush.mock.lastCall?.[0]).toBeTypeOf('function'));
  const flush = registerFlush.mock.lastCall?.[0];
  await expect(flush!()).resolves.toBeNull();
  expect(onLiveScene).not.toHaveBeenCalled();
});

beforeEach(() => {
  vi.resetAllMocks();
  getEditorScene.mockResolvedValue(opened);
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
  vi.unstubAllGlobals();
});

it('builds the map maker chrome from the UI library', async () => {
  const { container } = render(<MapEditor gameId="game" scene="cellar" />);

  const undo = await screen.findByRole('button', { name: 'Undo' });
  for (const name of ['Redo', 'Select and move', 'Paint', 'Erase', 'Layers']) {
    expect(screen.getByRole('button', { name })).toHaveClass('ogm-glass-orb');
  }
  expect(undo.parentElement).toHaveClass('ogm-dev-panel-actions');
  expect(screen.getByRole('toolbar', { name: 'Tools' })).toHaveClass('ogm-glass-pane');
  expect(container.querySelector('.map-tray')).toHaveClass('ogm-glass-pane');
  expect(screen.getByRole('button', { name: 'Select and move' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Save map' })).toHaveClass('ogm-tone-go');

  fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
  const layers = screen.getByRole('list', { name: 'Layers' });
  for (const row of layers.querySelectorAll('button')) {
    expect(row).toHaveClass('ogm-glass-menu-item');
    expect(row).toHaveAttribute('aria-pressed', 'true');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Floor' }));
  expect(screen.getByRole('button', { name: 'Floor' })).toHaveAttribute('aria-pressed', 'false');
});

it('fits the map beside a landscape tray wider than half of the map surface', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly measure: () => void) {}
      observe(element: HTMLElement) {
        if (!element.classList.contains('map-tray')) return;
        Object.defineProperties(element, {
          offsetLeft: { value: 244 },
          offsetWidth: { value: 340 },
          offsetHeight: { value: 360 },
        });
        Object.defineProperty(element.parentElement, 'offsetWidth', { value: 660 });
        element.style.setProperty('--ogm-dev-panel-layout', 'side');
        this.measure();
      }
      disconnect() {}
    },
  );
  render(<MapEditor gameId="side-tray" scene="cellar" />);
  await waitFor(() => expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-right-inset', '416'));
});

it('refits the map when the floating Chat control moves the tray', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly measure: () => void) {}
      observe(element: HTMLElement) {
        if (!element.classList.contains('map-tray')) return;
        Object.defineProperties(element, {
          offsetLeft: {
            get: () => (element.closest('.edit-workspace')?.querySelector('.edit-workspace-chat-bubble') ? 244 : 320),
          },
          offsetHeight: { value: 360 },
        });
        Object.defineProperty(element.parentElement, 'offsetWidth', { value: 660 });
        element.style.setProperty('--ogm-dev-panel-layout', 'side');
        this.measure();
      }
      disconnect() {}
    },
  );
  const workspace = (chat: boolean) => (
    <div className="edit-workspace">
      <MapEditor gameId="chat-tray" scene="cellar" />
      {chat && <div className="edit-workspace-chat-bubble" />}
    </div>
  );
  const view = render(workspace(false));
  await waitFor(() => expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-right-inset', '340'));
  view.rerender(workspace(true));
  await waitFor(() => expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-right-inset', '416'));
  view.rerender(workspace(false));
  await waitFor(() => expect(screen.getByTestId('map-canvas')).toHaveAttribute('data-right-inset', '340'));
});

it('uses the locked palette with catalogue metadata for search, sets and tags', async () => {
  getEditorScene.mockResolvedValue({
    ...opened,
    sprites: { ...opened.sprites, pine: { facings: { E: '/pine.png' } } },
  });
  render(
    <MapEditor
      gameId="map-filters"
      scene="cellar"
      catalogue={{
        groups: [{ id: 'nature', label: 'Nature' }],
        packs: [{ id: 'forest', label: 'Forest set' }],
        items: [
          { id: 'pine', label: 'Pine', pack: 'forest', group: 'nature', tag: 'Tree', tags: ['forest'] },
          { id: 'unlocked', label: 'Unlocked', pack: 'forest', group: 'nature', tag: 'Tree' },
        ],
      }}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Nature' }));
  expect(screen.getByRole('button', { name: 'pine' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Unlocked' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Set' }));
  fireEvent.click(screen.getByRole('button', { name: 'Forest set' }));
  expect(screen.queryByRole('button', { name: /^stone$/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tags' }));
  fireEvent.click(screen.getByRole('button', { name: 'Forest' }));
  expect(screen.getByRole('button', { name: 'pine' })).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search assets' }), { target: { value: 'unmatched' } });
  expect(screen.queryByRole('button', { name: 'pine' })).not.toBeInTheDocument();
  expect(screen.getByText('No matching assets')).toBeVisible();
});

it('keeps asset thumbnails mounted while the pointer moves between map cells', async () => {
  render(<MapEditor gameId="map-hover" scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  thumbnailCalls.mockClear();
  const canvas = screen.getByTestId('map-canvas');
  fireEvent.mouseMove(canvas, { clientX: 2 });
  fireEvent.mouseMove(canvas, { clientX: 3 });
  fireEvent.mouseMove(canvas, { clientX: 4 });
  expect(thumbnailCalls).not.toHaveBeenCalled();
});

it('keeps the search usable when catalogue metadata replaces the default map category', async () => {
  const editor = render(<MapEditor gameId="map-late-catalogue" scene="cellar" />);
  expect(await screen.findByRole('button', { name: 'stone' })).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search assets' }), { target: { value: 'sto' } });

  editor.rerender(
    <MapEditor
      gameId="map-late-catalogue"
      scene="cellar"
      catalogue={{
        groups: [{ id: 'ground', label: 'Ground' }],
        packs: [{ id: 'masonry', label: 'Masonry' }],
        items: [{ id: 'stone', label: 'Stone', pack: 'masonry', group: 'ground', tag: 'Stone' }],
      }}
    />,
  );

  expect(screen.getByRole('searchbox', { name: 'Search assets' })).toHaveValue('sto');
  expect(screen.getByRole('button', { name: 'Ground' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'stone' })).toBeVisible();
});

it('creates a named map from the editor and reopens it from the real scene strip', async () => {
  const onSaved = vi.fn();
  saveEditorScene.mockRejectedValueOnce(new ApiError(409, {})).mockResolvedValueOnce({ rev: 1, saved: true });
  const editor = render(<MapEditor gameId="map-save" scene="cellar" onSaved={onSaved} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Save map' }));
  const dialog = screen.getByRole('dialog', { name: 'Save map' });
  const save = within(dialog).getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  const input = within(dialog).getByRole('textbox', { name: 'Scene name' });
  fireEvent.change(input, { target: { value: '  ' } });
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: 'Cellar!' } });
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('already uses that name');
  expect(saveEditorScene).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'Hall of Statues' } });
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('already uses that name');
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'Hall of Lanterns' } });
  fireEvent.click(save);
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('hall-of-lanterns', true));
  expect(saveEditorScene).toHaveBeenLastCalledWith('map-save', 'hall-of-lanterns', {
    baseRev: 0,
    createOnly: true,
    doc: { ...opened.doc, scene: 'hall-of-lanterns' },
    label: 'Hall of Lanterns',
  });
  editor.unmount();

  const name = 'Hall of Lanterns';
  getEditorScenes.mockResolvedValue({ scenes: [{ id: 'hall-of-lanterns', name, rev: 1, author: 'kevin' }] });
  getEditorScene.mockResolvedValue({ ...opened, name, doc: { ...opened.doc, scene: 'hall-of-lanterns' } });
  function ReopenedScene() {
    const [params] = useSearchParams();
    const scene = params.get('scene');
    return scene && <MapEditor gameId="map-save" scene={scene} />;
  }
  render(
    <MemoryRouter initialEntries={['/g/map-save?mode=edit&rev=4']}>
      <SceneStrip gameId="map-save" panelOpen />
      <ReopenedScene />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Hall of Lanterns, changed by you, revision 1' }));
  expect(await screen.findByRole('region', { name: 'Map' })).toBeVisible();
  expect(getEditorScene).toHaveBeenLastCalledWith('map-save', 'hall-of-lanterns');
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  expect(screen.getByRole('textbox', { name: 'Scene name' })).toHaveValue(name);
});

it('refreshes Scenes for a copy that finishes saving after Map closes', async () => {
  const gameId = 'map-save-copy-after-close';
  const name = 'Hall of Lanterns';
  const scene = { id: 'cellar', rev: 1, author: 'kevin' };
  getEditorScenes.mockResolvedValueOnce({ scenes: [scene] }).mockResolvedValue({
    scenes: [scene, { ...scene, id: 'hall-of-lanterns', name }],
  });
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );

  function Workspace({ showMap }: { showMap: boolean }) {
    const map = useMapNavigation(gameId);
    const [params] = useSearchParams();
    return (
      <>
        <SceneStrip gameId={gameId} revision={map.revision} panelOpen />
        <output aria-label="Selected scene">{params.get('scene')}</output>
        {showMap && map.scene && <MapEditor gameId={gameId} scene={map.scene} onSaved={map.saved} />}
      </>
    );
  }

  const editor = render(<Workspace showMap />, {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={['/g/game?mode=edit&scene=cellar']}>{children}</MemoryRouter>
    ),
  });
  expect(await screen.findByRole('button', { name: 'Cellar, changed by you, revision 1' })).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Save map' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Save map' }));
  fireEvent.change(dialog.getByRole('textbox', { name: 'Scene name' }), { target: { value: name } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveEditorScene).toHaveBeenCalledOnce());
  editor.rerender(<Workspace showMap={false} />);
  await act(async () => finishSave({ rev: 1, saved: true }));

  expect(await screen.findByRole('button', { name: `${name}, changed by you, revision 1` })).toBeVisible();
  expect(screen.getByRole('status', { name: 'Selected scene' })).toHaveTextContent('cellar');
});

it('saves an existing legacy scene whose ID ends in a hyphen', async () => {
  getEditorScene.mockResolvedValue({ ...opened, doc: { ...opened.doc, scene: 'cellar-' } });
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: 2, doc, saved: true }));
  render(<MapEditor gameId="map-legacy-name" scene="cellar-" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  expect(saveEditorScene).toHaveBeenCalledWith('map-legacy-name', 'cellar-', {
    baseRev: 1,
    doc: expect.objectContaining({ scene: 'cellar-' }),
    label: 'Map maker',
  });
});

it('saves a map under a title outside the scene ID alphabet', async () => {
  const name = '灯籠の間';
  const onSaved = vi.fn();
  vi.stubGlobal('crypto', webcrypto);
  saveEditorScene.mockResolvedValueOnce({ rev: 1, saved: true }).mockRejectedValueOnce(new ApiError(409, {}));
  render(<MapEditor gameId="map-unicode-name" scene="cellar" onSaved={onSaved} />);
  const save = await screen.findByRole('button', { name: 'Save map' });
  const submit = () => {
    fireEvent.click(save);
    const dialog = within(screen.getByRole('dialog', { name: 'Save map' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Scene name' }), { target: { value: name } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  };
  submit();
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  const [scene] = onSaved.mock.calls[0]!;
  expect(scene).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
  expect(saveEditorScene).toHaveBeenCalledExactlyOnceWith('map-unicode-name', scene, {
    baseRev: 0,
    createOnly: true,
    doc: { ...opened.doc, scene },
    label: name,
  });
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('already uses that name');
  expect(saveEditorScene.mock.calls[1]?.[1]).toBe(scene);
});

it('rebases edits and undo onto the merged revision returned while painting', async () => {
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: 3, doc, saved: true }));
  render(<MapEditor gameId="map-pending" scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  const save = screen.getByRole('button', { name: 'Save map' });
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(save).toHaveAttribute('aria-busy', 'true');

  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 1' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };
  expect(sent.doc.layers.floor?.tiles).toEqual({ '0,0': { asset: 'stone', facing: 'E' } });
  const merged = structuredClone(sent.doc);
  merged.layers.floor!.tiles!['0,0'] = { asset: 'stone', facing: 'E', lockedBy: 'creator' };
  merged.layers.floor!.tiles!['2,0'] = { asset: 'agent-stone', facing: 'E' };
  finishSave({ rev: 2, doc: merged, saved: true });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(save).toHaveAttribute('data-unchanged', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Redo' }));

  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveAttribute('data-unchanged', 'true'));
  expect(saveEditorScene.mock.calls[1]?.[2]).toMatchObject({
    baseRev: 2,
    doc: {
      layers: {
        floor: {
          tiles: {
            '0,0': { asset: 'stone', lockedBy: 'creator' },
            '1,0': { asset: 'stone' },
            '2,0': { asset: 'agent-stone' },
          },
        },
      },
    },
  });
});

it('keeps an independently saved creator lock when a pending edit paints the same tile', async () => {
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: 4, doc, saved: true }));
  render(<MapEditor gameId="map-concurrent-lock" scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  const save = screen.getByRole('button', { name: 'Save map' });
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));

  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 1' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };
  const merged = structuredClone(sent.doc);
  merged.layers.floor!.tiles!['1,0'] = { asset: 'stone', facing: 'E', lockedBy: 'creator' };
  await act(async () => finishSave({ rev: 3, doc: merged, saved: true }));

  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 2' }));
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveAttribute('data-unchanged', 'true'));
  const next = saveEditorScene.mock.calls[1]?.[2] as { baseRev: number; doc: SceneDoc };
  expect(next.baseRev).toBe(3);
  expect(next.doc.layers.floor?.tiles?.['1,0']).toEqual({ asset: 'stone', facing: 'E', lockedBy: 'creator' });
});

it('preserves a stroke in the reopened map when a save from its previous mount finishes', async () => {
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: 3, doc, saved: true }));
  const editor = render(<MapEditor gameId="map-reopen-during-save" scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };
  editor.unmount();
  render(<MapEditor gameId="map-reopen-during-save" scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  const save = screen.getByRole('button', { name: 'Save map' });
  const cell = screen.getByRole('button', { name: 'Paint cell 1' });
  fireEvent.pointerDown(cell);
  const merged = structuredClone(sent.doc);
  merged.layers.floor!.tiles!['2,0'] = { asset: 'agent-stone', facing: 'E' };
  await act(async () => finishSave({ rev: 2, doc: merged, saved: true }));
  expect(save).toHaveAttribute('data-unchanged', 'true');
  fireEvent.pointerUp(cell);
  expect(save).toHaveAttribute('data-unchanged', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(save).toHaveAttribute('data-unchanged', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveAttribute('data-unchanged', 'true'));
  expect(saveEditorScene.mock.calls[1]?.[2]).toMatchObject({
    baseRev: 2,
    doc: {
      layers: {
        floor: {
          tiles: {
            '0,0': { asset: 'stone' },
            '1,0': { asset: 'stone' },
            '2,0': { asset: 'agent-stone' },
          },
        },
      },
    },
  });
});

it('waits for a pending save before saving edits from a reopened map', async () => {
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: 3, doc, saved: true }));
  const gameId = 'map-reopen-and-save';
  const editor = render(<MapEditor gameId={gameId} scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };

  editor.unmount();
  render(<MapEditor gameId={gameId} scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  fireEvent.click(screen.getByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 1' }));
  const save = screen.getByRole('button', { name: 'Save map' });
  expect(save).toBeDisabled();

  await act(async () => finishSave({ rev: 2, doc: sent.doc, saved: true }));
  expect(save).toBeEnabled();
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveAttribute('data-unchanged', 'true'));
  const next = saveEditorScene.mock.calls[1]?.[2] as { baseRev: number; doc: SceneDoc };
  expect(next.baseRev).toBe(2);
  expect(next.doc.layers.floor?.tiles).toEqual({ '1,0': { asset: 'stone', facing: 'E' } });
});

it.each([2, 3])('keeps Undo when a reopened map reads revision %i before the save completes', async (readRev) => {
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: readRev + 1, doc, saved: true }));
  const gameId = `map-reopen-after-undo-${readRev}`;
  const editor = render(<MapEditor gameId={gameId} scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  editor.unmount();

  const merged = structuredClone(sent.doc);
  merged.layers.floor!.tiles!['0,0']!.lockedBy = 'creator';
  const reopened = structuredClone(merged);
  if (readRev > 2) reopened.layers.floor!.tiles!['2,0'] = { asset: 'agent-stone', facing: 'E' };
  getEditorScene.mockResolvedValueOnce({ ...opened, rev: readRev, doc: reopened });
  await act(async () => {
    render(<MapEditor gameId={gameId} scene="cellar" />);
  });
  await act(async () => finishSave({ rev: 2, doc: merged, saved: true }));

  const save = screen.getByRole('button', { name: 'Save map' });
  expect(save).toHaveAttribute('data-unchanged', 'false');
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveAttribute('data-unchanged', 'true'));
  const next = saveEditorScene.mock.calls[1]?.[2] as { baseRev: number; doc: SceneDoc };
  expect(next.baseRev).toBe(readRev);
  expect(next.doc.layers.floor?.tiles).toEqual(readRev > 2 ? { '2,0': { asset: 'agent-stone', facing: 'E' } } : {});
});

it.each([2, 3])('keeps Undo when the reopened map reads revision %i after the save completes', async (readRev) => {
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  saveEditorScene.mockImplementationOnce(async (_game, _scene, { doc }) => ({ rev: readRev + 1, doc, saved: true }));
  const gameId = `map-read-after-save-${readRev}`;
  const editor = render(<MapEditor gameId={gameId} scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 0' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };
  editor.unmount();

  let finishRead: (value: EditorScene) => void = () => {};
  getEditorScene.mockReturnValueOnce(
    new Promise<EditorScene>((resolve) => {
      finishRead = resolve;
    }),
  );
  render(<MapEditor gameId={gameId} scene="cellar" />);
  const save = screen.getByRole('button', { name: 'Save map' });
  expect(save).toBeDisabled();

  const merged = structuredClone(sent.doc);
  merged.layers.floor!.tiles!['0,0']!.lockedBy = 'creator';
  await act(async () => finishSave({ rev: 2, doc: merged, saved: true }));
  expect(save).toHaveAttribute('data-unchanged', 'true');
  const reopened = structuredClone(merged);
  if (readRev > 2) reopened.layers.floor!.tiles!['2,0'] = { asset: 'agent-stone', facing: 'E' };
  await act(async () => finishRead({ ...opened, rev: readRev, doc: reopened }));

  const undo = screen.getByRole('button', { name: 'Undo' });
  expect(undo).toBeEnabled();
  fireEvent.click(undo);
  expect(save).toHaveAttribute('data-unchanged', 'false');
  fireEvent.click(save);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveAttribute('data-unchanged', 'true'));
  const next = saveEditorScene.mock.calls[1]?.[2] as { baseRev: number; doc: SceneDoc };
  expect(next.baseRev).toBe(readRev);
  expect(next.doc.layers.floor?.tiles).toEqual(readRev > 2 ? { '2,0': { asset: 'agent-stone', facing: 'E' } } : {});
});

it.each([
  { asset: 'agent-stone', unchanged: 'true' },
  { asset: 'stone', unchanged: 'false' },
])('handles a drag when the merged head returns $asset at its source', async ({ asset, unchanged }) => {
  const original = structuredClone(opened.doc);
  original.layers.floor!.tiles = { '0,0': { asset: 'stone', facing: 'E' } };
  getEditorScene.mockResolvedValue({ ...opened, doc: original });
  let finishSave: (value: unknown) => void = () => {};
  saveEditorScene.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  const gameId = `map-drag-${asset}`;
  const editor = render(<MapEditor gameId={gameId} scene="cellar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Paint cell 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save map' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Save map' })).getByRole('button', { name: 'Save' }));
  const sent = saveEditorScene.mock.calls[0]?.[2] as { doc: SceneDoc };

  editor.unmount();
  render(<MapEditor gameId={gameId} scene="cellar" />);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Paint cell 0' }));
  expect(screen.getByRole('toolbar', { name: 'Selected piece' })).toBeVisible();

  const merged = structuredClone(sent.doc);
  merged.layers.floor!.tiles!['0,0'] = { asset, facing: 'E', ...(asset === 'stone' ? { lockedBy: 'creator' } : {}) };
  await act(async () => finishSave({ rev: 2, doc: merged, saved: true }));
  expect(screen.getByRole('button', { name: 'Save map' })).toHaveAttribute('data-unchanged', 'true');
  fireEvent.pointerUp(screen.getByRole('button', { name: 'Paint cell 2' }));
  expect(screen.getByRole('button', { name: 'Save map' })).toHaveAttribute('data-unchanged', unchanged);
});
