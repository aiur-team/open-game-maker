// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MapPointer } from './MapCanvas';

vi.mock('../api', () => ({
  getEditorScene: vi.fn().mockResolvedValue({
    rev: 1,
    author: null,
    doc: {
      schemaVersion: 1,
      game: 'game',
      scene: 'cellar',
      packAdapter: 'sprite',
      layers: { floor: { kind: 'tiles', order: 0 }, decor: { kind: 'tiles', order: 1 } },
      objects: {},
      hd2d: {},
    },
    sprites: { stone: { facings: { E: '/stone.png' } } },
    models: { model: '/model.glb' },
  }),
  saveEditorScene: vi.fn(),
}));
vi.mock('./MapCanvas', () => ({
  MapCanvas: ({
    children,
    onPress,
    onRelease,
  }: {
    children?: ReactNode;
    onPress(at: MapPointer): void;
    onRelease(at: MapPointer): void;
  }) => (
    <div className="map-canvas">
      <button
        type="button"
        onClick={() => {
          const point = { x: 0, y: 0 };
          onPress({ point, cell: point });
          onRelease({ point, cell: point });
        }}
      >
        Map cell
      </button>
      {children}
    </div>
  ),
}));
vi.mock('./pack', async (actual) => ({
  ...(await actual<typeof import('./pack')>()),
  packFor: () => ({ groups: ['floor'], layerFor: () => 'floor', adapter: { facings: () => ['E'] } }),
  assetLabels: (assets: string[]) => new Map(assets.map((asset) => [asset, asset])),
}));
vi.mock('../sfx', () => ({ editorSfx: vi.fn() }));
import { MapEditor } from './MapEditor';
import { selectPieces, useOpenMap } from './open-map';
import { getEditorScene, saveEditorScene, type EditorScene } from '../api';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

it('builds the map maker chrome from the UI library', async () => {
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
  expect(screen.getByRole('option', { name: 'stone' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'model' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
  const layers = screen.getByRole('list', { name: 'Layers' });
  for (const row of layers.querySelectorAll('button')) {
    expect(row).toHaveClass('ogm-glass-menu-item');
    expect(row).toHaveAttribute('aria-pressed', 'true');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Floor' }));
  expect(screen.getByRole('button', { name: 'Floor' })).toHaveAttribute('aria-pressed', 'false');
});

function room(scene: string): EditorScene {
  return {
    rev: 1,
    author: null,
    doc: {
      schemaVersion: 1,
      game: 'game',
      scene,
      packAdapter: 'sprite',
      layers: { floor: { kind: 'tiles', order: 0 } },
      objects: {},
      hd2d: {},
    },
    sprites: { stone: { facings: { E: '/stone.png' } } },
  };
}

async function paintStone() {
  fireEvent.click(await screen.findByRole('option', { name: 'stone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Map cell' }));
}

it('reports the opened head and the saved revision without reporting unsaved edits', async () => {
  const opened = room('dungeon');
  const doc = {
    ...opened.doc,
    layers: {
      floor: { kind: 'tiles' as const, order: 0, tiles: { '0,0': { asset: 'stone', lockedBy: 'creator' as const } } },
    },
  };
  vi.mocked(getEditorScene).mockResolvedValueOnce(opened);
  vi.mocked(saveEditorScene).mockResolvedValueOnce({ doc, rev: 2, saved: true });
  const onSceneHead = vi.fn();
  render(<MapEditor gameId="game" scene="dungeon" onSceneHead={onSceneHead} />);

  await paintStone();
  expect(onSceneHead.mock.calls).toEqual([[{ doc: opened.doc, rev: 1 }]]);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSceneHead).toHaveBeenLastCalledWith({ doc, rev: 2 }));
});

it('waits for the pending save when the original scene is reopened', async () => {
  const opened = room('crypt');
  const next = room('hall');
  const saved = { doc: opened.doc, rev: 2, saved: true };
  let completeSave!: (result: Awaited<ReturnType<typeof saveEditorScene>>) => void;
  const pending = new Promise<Awaited<ReturnType<typeof saveEditorScene>>>((resolve) => {
    completeSave = resolve;
  });
  let currentHead = opened;
  vi.mocked(getEditorScene)
    .mockResolvedValueOnce(opened)
    .mockResolvedValueOnce(next)
    .mockImplementationOnce(async () => currentHead);
  vi.mocked(saveEditorScene).mockReturnValueOnce(pending);
  const onSceneHead = vi.fn();
  const onSaving = vi.fn();
  const view = render(
    <MapEditor key="crypt" gameId="game" scene="crypt" onSceneHead={onSceneHead} onSaving={onSaving} />,
  );

  await paintStone();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSaving.mock.calls).toEqual([[true]]);
  view.rerender(<MapEditor key="hall" gameId="game" scene="hall" onSceneHead={onSceneHead} />);
  await waitFor(() => expect(onSceneHead).toHaveBeenLastCalledWith({ doc: next.doc, rev: 1 }));
  await act(async () => {
    view.rerender(<MapEditor key="crypt" gameId="game" scene="crypt" onSceneHead={onSceneHead} />);
  });
  expect(onSceneHead.mock.calls).toEqual([[{ doc: opened.doc, rev: 1 }], [{ doc: next.doc, rev: 1 }]]);

  currentHead = { ...opened, rev: saved.rev };
  await act(async () => {
    completeSave(saved);
  });
  expect(onSaving.mock.calls).toEqual([[true], [false]]);
  expect(onSceneHead.mock.calls).toEqual([
    [{ doc: opened.doc, rev: 1 }],
    [{ doc: next.doc, rev: 1 }],
    [{ doc: opened.doc, rev: 2 }],
  ]);
});

it('waits for the current head before saving a cached draft', async () => {
  const opened = room('vault');
  vi.mocked(getEditorScene).mockResolvedValueOnce(opened);
  const first = render(<MapEditor gameId="game" scene="vault" />);
  await paintStone();
  first.unmount();

  let finishRead!: (scene: EditorScene) => void;
  vi.mocked(getEditorScene).mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
  const saved = { doc: opened.doc, rev: 2, saved: true };
  vi.mocked(saveEditorScene).mockClear().mockResolvedValueOnce(saved);
  const onSceneHead = vi.fn();
  render(<MapEditor gameId="game" scene="vault" onSceneHead={onSceneHead} />);

  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(saveEditorScene).not.toHaveBeenCalled();

  await act(async () => finishRead(opened));
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(onSceneHead).toHaveBeenLastCalledWith({ doc: saved.doc, rev: saved.rev }));
});

it('gives its presses to a card in hand, until one of its own tools is taken', async () => {
  vi.mocked(getEditorScene).mockResolvedValueOnce(room('hand'));
  render(<MapEditor gameId="game" scene="hand" />);
  await paintStone();
  const steps = () => screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(steps()).toBe(true);

  const presses = { onPress: vi.fn(), onRelease: vi.fn(), onDrag: vi.fn(), onCancel: vi.fn(), onHover: vi.fn() };
  const putDown = vi.fn(() => useOpenMap.setState({ hand: undefined }));
  act(() => useOpenMap.setState({ hand: { presses, putDown } }));
  const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
  expect(pressed('Paint')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Map cell' }));
  expect(presses.onPress).toHaveBeenCalledTimes(1);
  expect(presses.onRelease).toHaveBeenCalledTimes(1);
  expect(steps()).toBe(true);

  await paintStone();
  expect(putDown).toHaveBeenCalledTimes(1);
  expect(steps()).toBe(false);
  // The piece that a card became is selected like one that was pressed, for as long as its scene is open.
  fireEvent.click(screen.getByRole('button', { name: 'Select and move' }));
  act(() => selectPieces([{ layer: 'floor', cell: '0,0' }]));
  expect(screen.getByRole('toolbar', { name: 'Selected piece' })).toBeInTheDocument();
  act(() => useOpenMap.setState({ hand: { presses, putDown } }));
  expect(screen.queryByRole('toolbar', { name: 'Selected piece' })).toBeNull();
  act(() => useOpenMap.setState({ hand: undefined }));
  cleanup();
  expect(useOpenMap.getState().selection).toEqual([]);
});
