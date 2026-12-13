import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router';

import { GlassEditorStrip } from '../../../components/glass';
import { loadScenes, sceneEditorPath } from './scene-source';
import { useEditorSceneStripItems } from './useEditorSceneStripItems';

const getEditorScenes = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ getEditorScenes }));

type Props = {
  gameId?: string;
  build?: string;
  scenarios?: readonly string[];
  enabled?: boolean;
  sceneOptions?: Parameters<typeof useEditorSceneStripItems>[4];
};

const defaults = { gameId: 'goblin-cellar', build: 'first-build' };
const cavernScenarios = ['crypt'];

function EditTiles({ gameId = defaults.gameId, build = defaults.build, scenarios, enabled, sceneOptions }: Props) {
  const scenes = useEditorSceneStripItems(gameId, build, scenarios, enabled, sceneOptions);
  const { search } = useLocation();
  return (
    <>
      <GlassEditorStrip items={scenes} onSearch={vi.fn()} />
      <output>{search}</output>
    </>
  );
}

function view(props: Props = {}, search = '?mode=edit&keep=1') {
  return (
    <MemoryRouter initialEntries={[`/g/${props.gameId ?? defaults.gameId}${search}`]}>
      <EditTiles {...props} />
    </MemoryRouter>
  );
}

beforeEach(() => {
  getEditorScenes.mockReset();
  getEditorScenes.mockResolvedValue({ scenes: [] });
});

it('loads scene documents and starts scenarios from the combined strip in edit mode', async () => {
  getEditorScenes.mockResolvedValue({
    scenes: [{ id: 'tavern', rev: 2, author: 'agent:1212', ticket: '1208' }],
  });
  const { rerender } = render(view({ enabled: false, scenarios: cavernScenarios }));
  expect(getEditorScenes).not.toHaveBeenCalled();
  expect(screen.queryByRole('group', { name: 'Scenes and assets' })).toBeNull();

  rerender(view({ enabled: true, scenarios: cavernScenarios }));
  const tiles = within(await screen.findByRole('group', { name: 'Scenes and assets' }));
  const document = await tiles.findByRole('button', {
    name: 'Tavern, changed by an agent, revision 2, from ticket 1208',
  });
  const scenario = tiles.getByRole('button', { name: 'Crypt, changed by an agent' });
  fireEvent.click(scenario);
  expect(scenario).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('scenario=crypt');

  fireEvent.click(document);
  expect(document).toHaveAttribute('aria-pressed', 'true');
  const query = new URLSearchParams(screen.getByRole('status').textContent ?? '');
  expect(Object.fromEntries(query)).toEqual({ mode: 'edit', keep: '1', scene: 'tavern' });
});

it('shows distinct names for saved scenes without thumbnails', async () => {
  getEditorScenes.mockResolvedValue({
    scenes: [
      { id: 'goblin-cave', rev: 1, author: 'kevin' },
      { id: 'goblin-cellar', rev: 1, author: 'kevin' },
    ],
  });
  render(view());

  const cave = await screen.findByRole('button', { name: /^Goblin cave,/ });
  const cellar = screen.getByRole('button', { name: /^Goblin cellar,/ });
  expect(within(cave).getByText('Goblin cave')).toBeVisible();
  expect(within(cellar).getByText('Goblin cellar')).toBeVisible();
});

it('keeps a running build’s scenarios through a remount and clears them for a new build', async () => {
  const { rerender } = render(view({ scenarios: cavernScenarios }));
  const title = { name: 'Crypt, changed by an agent' };
  expect(await screen.findByRole('button', title)).toBeInTheDocument();
  rerender(view());
  expect(screen.getByRole('button', title)).toBeInTheDocument();
  rerender(view({ build: 'next-build' }));
  expect(screen.queryByRole('button', title)).toBeNull();
});

it('clears a previous game’s documents and scenarios immediately', async () => {
  getEditorScenes.mockResolvedValueOnce({ scenes: [{ id: 'cellar', rev: 1, author: 'kevin' }] });
  const { rerender } = render(view({ scenarios: cavernScenarios }));
  expect(await screen.findByRole('button', { name: 'Cellar, changed by you, revision 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Crypt, changed by an agent' })).toBeInTheDocument();

  rerender(view({ gameId: 'blobs' }));
  expect(screen.queryByRole('group', { name: 'Scenes and assets' })).toBeNull();
  await act(async () => {});
});

it('retains fixture deep links and their selected and live scene information', async () => {
  render(view({ gameId: 'dusk-helm' }, '?mode=edit&scenes=fixture&scenario=lush-fields'));
  const selected = await screen.findByRole('button', { name: 'Lush fields, changed by an agent, revision 3' });
  expect(selected).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Goblin cave, an agent is changing it, revision 5' })).toBeInTheDocument();
  expect(getEditorScenes).not.toHaveBeenCalled();
  expect(await loadScenes('blobs', 'fixture')).toEqual([]);
});

it('keeps search accessible when scene documents are unavailable', async () => {
  getEditorScenes.mockRejectedValue(new Error('scenery_source_unavailable'));
  render(view());
  await act(async () => {});
  expect(screen.queryByRole('group', { name: 'Scenes and assets' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Search assets' })).toBeInTheDocument();
});

it('links to the scene and revision an agent pushed', () => {
  expect(sceneEditorPath('dusk-helm', 'goblin-cave', 3)).toBe('/g/dusk-helm?mode=edit&scene=goblin-cave&rev=3');
  expect(sceneEditorPath('dusk helm', 'goblin-cave')).toBe('/g/dusk%20helm?mode=edit&scene=goblin-cave');
});

it('waits for saving and distinguishes a named map from a same-name running scenario', async () => {
  getEditorScenes.mockResolvedValue({ scenes: [{ id: 'crypt', name: 'Crypt', rev: 2, author: 'owner' }] });
  const beforeOpen = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const onOpen = vi.fn();
  render(
    view(
      { scenarios: cavernScenarios, sceneOptions: { beforeOpen, onOpen, preserveRun: true } },
      '?mode=edit&scene=cave&scenario=crypt&rev=7',
    ),
  );
  const saved = await screen.findByRole('button', { name: 'Crypt, changed by you, revision 2' });
  const runtime = screen.getByRole('button', { name: 'Crypt, changed by an agent' });

  await act(async () => fireEvent.click(saved));
  expect(screen.getByRole('status')).toHaveTextContent('scene=cave&scenario=crypt&rev=7');
  expect(onOpen).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(saved));
  expect(screen.getByRole('status')).toHaveTextContent('scene=crypt&scenario=crypt');
  expect(screen.getByRole('status')).not.toHaveTextContent('rev=');
  expect(saved).toHaveAttribute('aria-pressed', 'true');
  expect(runtime).toHaveAttribute('aria-pressed', 'false');

  await act(async () => fireEvent.click(runtime));
  expect(screen.getByRole('status')).not.toHaveTextContent('scene=');
  expect(screen.getByRole('status')).toHaveTextContent('scenario=crypt');
  expect(saved).toHaveAttribute('aria-pressed', 'false');
  expect(runtime).toHaveAttribute('aria-pressed', 'true');
  expect(onOpen).toHaveBeenCalledTimes(2);
});

it('reopens the selected saved scene without changing the URL or flushing the map', async () => {
  getEditorScenes.mockResolvedValue({ scenes: [{ id: 'cave', rev: 1, author: 'owner' }] });
  const beforeOpen = vi.fn();
  const onOpen = vi.fn();
  const query = '?mode=edit&scene=cave&scenario=crypt';
  render(view({ sceneOptions: { beforeOpen, onOpen, preserveRun: true } }, query));

  const cave = await screen.findByRole('button', { name: 'Cave, changed by you, revision 1' });
  expect(cave).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(cave);
  expect(onOpen).toHaveBeenCalledOnce();
  expect(beforeOpen).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent(query);
});
