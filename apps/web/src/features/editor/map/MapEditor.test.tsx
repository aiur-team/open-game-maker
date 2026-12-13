// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    models: { model: '/model.glb' },
  }),
  saveEditorScene: vi.fn(),
}));
vi.mock('./MapCanvas', () => ({
  MapCanvas: ({ children }: { children?: ReactNode }) => <div className="map-canvas">{children}</div>,
}));
vi.mock('./pack', () => ({
  packFor: () => ({ groups: ['floor'], layerFor: () => 'floor', adapter: { facings: () => ['E'] } }),
  assetLabels: (assets: string[]) => new Map(assets.map((asset) => [asset, asset])),
}));
import { MapEditor } from './MapEditor';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
