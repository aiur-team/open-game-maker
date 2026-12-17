import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DevPanelHost } from './DevPanelHost';
import { uiLibraryGallery, withUiPick } from './UiLibraryPanel';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@gm/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@gm/host')>()),
  navigateAssetFrame: navigate,
}));

const gallery = {
  gamesOrigin: 'https://games.example.test',
  gameId: 'game',
  buildId: 'build',
  path: 'ui-library/States.dc.html',
  title: 'Goblin Cellar',
};
const empty = { schemaVersion: 1, globals: {}, entities: {} };
const host = (uiLibrary?: typeof gallery) => (
  <DevPanelHost
    panels={[
      { id: 'audio', controls: [] },
      { id: 'arena', controls: [] },
      { id: 'map', controls: [] },
    ]}
    controls={[]}
    doc={empty}
    shipped={empty}
    selectedIds={[]}
    readOnly={false}
    onCommand={vi.fn()}
    onAction={vi.fn()}
    onRevert={vi.fn()}
    onSave={vi.fn()}
    uiLibrary={uiLibrary}
  />
);
let connect: (connected: boolean) => void;
beforeEach(() => {
  navigate.mockImplementation(() => ({
    connected: new Promise<boolean>((resolve) => (connect = resolve)),
    dispose: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  navigate.mockReset();
});

it('places the UI pick after Map and Arena, and only for a game with a gallery', () => {
  expect(withUiPick([{ id: 'map' }, { id: 'arena' }, { id: 'audio' }], gallery).map(({ id }) => id)).toEqual([
    'map',
    'arena',
    'ui',
    'audio',
  ]);
  expect(withUiPick([{ id: 'audio' }], gallery).map(({ id }) => id)).toEqual(['ui', 'audio']);
  expect(withUiPick([{ id: 'audio' }])).toEqual([{ id: 'audio' }]);
  expect(uiLibraryGallery({ id: 'game', title: 'Game', uiLibrary: gallery.path })).toBeUndefined();
  expect(uiLibraryGallery({ id: 'game', title: 'Game', uiLibrary: gallery.path, uiLibraryBuildId: 'b' })).toMatchObject(
    { gameId: 'game', buildId: 'b', path: gallery.path },
  );
});

it('no library: the rail has no UI pick', () => {
  render(host());
  expect(screen.queryByRole('button', { name: 'UI' })).not.toBeInTheDocument();
  const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
  expect(names).toEqual(['Minimize editor panels', 'Map', 'Arena', 'Audio', 'Chat']);
});

it('loading then gallery: opens the build gallery through the session-checked asset frame', async () => {
  render(host(gallery));
  const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
  expect(names).toEqual(['Minimize editor panels', 'Map', 'Arena', 'UI', 'Audio', 'Chat']);
  fireEvent.click(screen.getByRole('button', { name: 'UI' }));
  expect(screen.getByRole('button', { name: 'UI' })).toHaveAttribute('aria-pressed', 'true');
  const panel = screen.getByRole('region', { name: 'UI' });
  expect(screen.getByRole('status')).toHaveTextContent('Loading UI…');
  expect(panel.querySelector('.ogm-dev-panel-actions')).toBeNull();
  const [frame, options] = navigate.mock.calls[0]!;
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(frame).toHaveAttribute('title', 'Goblin Cellar UI component gallery');
  expect(options).toMatchObject({ gamesOrigin: gallery.gamesOrigin, gameId: 'game', buildId: 'build' });
  expect(options.params.get('uiLibrary')).toBe('ui-library/States.dc.html');
  await act(async () => connect(true));
  const viewport = screen.getByLabelText('UI component gallery, scroll to browse');
  expect(viewport).toBeVisible();
  expect(viewport).toContainElement(frame);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }));
  expect(screen.queryByRole('region', { name: 'UI' })).not.toBeInTheDocument();
});

it('error: offers a retry that reloads the gallery and returns focus to the pick', async () => {
  render(host(gallery));
  fireEvent.click(screen.getByRole('button', { name: 'UI' }));
  await act(async () => connect(false));
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load the UI library.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByRole('button', { name: 'UI' })).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('Loading UI…');
  expect(navigate).toHaveBeenCalledTimes(2);
});

it('closes the UI panel when another pick opens', () => {
  render(host(gallery));
  fireEvent.click(screen.getByRole('button', { name: 'UI' }));
  fireEvent.click(screen.getByRole('button', { name: 'Audio' }));
  expect(screen.queryByRole('region', { name: 'UI' })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Audio' })).toBeInTheDocument();
});
