import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router';

const { createEditorScene, getEditorScenes } = vi.hoisted(() => ({
  createEditorScene: vi.fn(),
  getEditorScenes: vi.fn(),
}));
vi.mock('../api', () => ({ createEditorScene, getEditorScenes }));

import { ApiError } from '../../../lib/api/client';
import { loadScenes, newSceneId, sceneEditorPath } from './scene-source';
import { SceneStrip } from './SceneStrip';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  getEditorScenes.mockReset();
  getEditorScenes.mockRejectedValue(new Error('scenery_source_unavailable'));
  createEditorScene.mockReset();
});

let search = '';
function Probe() {
  search = useLocation().search;
  return null;
}

async function renderStrip(entry: string, gameId = 'dusk-helm', canCreate = false) {
  const view = render(
    <MemoryRouter initialEntries={[entry]}>
      <SceneStrip gameId={gameId} canCreate={canCreate} />
      <Probe />
    </MemoryRouter>,
  );
  await act(async () => {});
  return view;
}

describe('scene source', () => {
  it("lists the game's scene documents with who wrote each head", async () => {
    getEditorScenes.mockResolvedValue({
      scenes: [
        {
          id: 'goblin-cave',
          rev: 4,
          author: 'agent:1212',
          updatedAt: '2026-11-21T00:00:00.000Z',
          ticket: '1208',
          agents: { '1208': 1, '1212': 4 },
        },
        { id: 'graveyard', rev: 2, author: 'kevin', updatedAt: '2026-11-20T00:00:00.000Z', agents: {} },
      ],
    });
    expect(await loadScenes('dusk-helm', null)).toEqual([
      { id: 'goblin-cave', title: 'Goblin cave', rev: 4, author: 'agent:1212', ticket: '1208' },
      { id: 'graveyard', title: 'Graveyard', rev: 2, author: 'kevin', ticket: undefined },
    ]);
    expect(getEditorScenes).toHaveBeenCalledWith('dusk-helm', undefined);
  });

  it("lists nothing when the game's scenes cannot be read, so the strip stays out of the way", async () => {
    expect(await loadScenes('dusk-helm', null)).toBeUndefined();
  });

  it('shows sample scenes only on a review link, so a live editor never lists made-up scenes', async () => {
    expect(await loadScenes('blobs', 'fixture')).toEqual([]);
    const scenes = await loadScenes('dusk-helm', 'fixture');
    expect(scenes?.map((scene) => [scene.title, scene.scenario])).toEqual([
      ['Graveyard landmark', 'graveyard-landmark'],
      ['Lush fields', 'lush-fields'],
      ['Goblin cave', 'goblin-cave'],
      ['Miniboss arena', 'miniboss-arena'],
    ]);
  });

  it('links straight to one scene in the editor, at the revision an agent pushed', () => {
    expect(sceneEditorPath('dusk-helm', 'goblin-cave', 3)).toBe('/g/dusk-helm?mode=edit&scene=goblin-cave&rev=3');
    expect(sceneEditorPath('dusk helm', 'goblin-cave')).toBe('/g/dusk%20helm?mode=edit&scene=goblin-cave');
  });

  it('makes a new scene the creator owns, without reusing an id', () => {
    expect(newSceneId(['scene-2'])).toBe('scene-3');
  });
});

describe('SceneStrip', () => {
  it('opens the saved first revision and lists it again after remount', async () => {
    getEditorScenes.mockResolvedValueOnce({ scenes: [] });
    createEditorScene.mockResolvedValue({ rev: 1, author: 'owner' });
    const view = await renderStrip('/g/cellar?mode=edit', 'cellar', true);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New scene' })));

    expect(createEditorScene).toHaveBeenCalledExactlyOnceWith('cellar', 'scene-1', expect.any(AbortSignal));
    expect(new URLSearchParams(search).get('scene')).toBe('scene-1');
    expect(screen.getByRole('button', { name: 'Scene 1, changed by you, revision 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    view.unmount();
    getEditorScenes.mockResolvedValueOnce({ scenes: [{ id: 'scene-1', rev: 1, author: 'owner' }] });
    await renderStrip(`/g/cellar${search}`, 'cellar', true);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    expect(screen.getByRole('button', { name: 'Scene 1, changed by you, revision 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('tries a different id if the repository or another editor already owns the proposed id', async () => {
    getEditorScenes.mockResolvedValue({ scenes: [] });
    createEditorScene.mockRejectedValueOnce(new ApiError(409, { error: 'scene_conflict' }));
    createEditorScene.mockResolvedValueOnce({ rev: 1, author: 'owner' });
    await renderStrip('/g/cellar?mode=edit', 'cellar', true);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New scene' })));

    expect(createEditorScene.mock.calls.map(([, id]) => id)).toEqual(['scene-1', 'scene-2']);
    expect(new URLSearchParams(search).get('scene')).toBe('scene-2');
  });

  it('skips occupied repository ids on a second click after exhausting the first attempt budget', async () => {
    getEditorScenes.mockResolvedValue({ scenes: [] });
    const reservedIds = Array.from({ length: 8 }, (_, index) => `scene-${index + 1}`);
    createEditorScene.mockImplementation((_, id: string) =>
      reservedIds.includes(id)
        ? Promise.reject(new ApiError(409, { error: 'scene_conflict' }))
        : Promise.resolve({ rev: 1, author: 'owner' }),
    );
    await renderStrip('/g/cellar?mode=edit', 'cellar', true);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New scene' })));
    expect(createEditorScene.mock.calls.map(([, id]) => id)).toEqual(reservedIds);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New scene' })));

    expect(createEditorScene.mock.calls.map(([, id]) => id)).toEqual([...reservedIds, 'scene-9']);
    expect(new URLSearchParams(search).get('scene')).toBe('scene-9');
  });

  it('enables creation after a temporarily unavailable scene list recovers', async () => {
    vi.useFakeTimers();
    getEditorScenes.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ scenes: [] });
    await renderStrip('/g/cellar?mode=edit', 'cellar', true);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    expect(screen.getByRole('button', { name: 'New scene' })).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByRole('button', { name: 'New scene' })).toBeEnabled();
  });

  it('keeps saved chips and lets creation retry after the refresh budget runs out', async () => {
    vi.useFakeTimers();
    getEditorScenes.mockResolvedValueOnce({ scenes: [{ id: 'scene-1', rev: 1, author: 'owner' }] });
    createEditorScene.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ rev: 1, author: 'owner' });
    await renderStrip('/g/cellar?mode=edit', 'cellar', true);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    const newScene = screen.getByRole('button', { name: 'New scene' });
    await act(async () => fireEvent.click(newScene));

    expect(screen.getByRole('button', { name: 'Scene 1, changed by you, revision 1' })).toBeVisible();
    expect(newScene).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(getEditorScenes).toHaveBeenCalledTimes(4);
    expect(newScene).toBeEnabled();

    await act(async () => fireEvent.click(newScene));
    expect(screen.getByRole('button', { name: 'Scene 1, changed by you, revision 1' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Scene 2, changed by you, revision 1' })).toBeVisible();
  });

  it('stays out of the edit page when the game has no scenes to list', async () => {
    await renderStrip('/g/dusk-helm?mode=edit');
    expect(screen.queryByRole('group', { name: 'Scenes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scenes' })).not.toBeInTheDocument();
  });

  it('shows real scenes without a review link and marks the opened one', async () => {
    getEditorScenes.mockResolvedValue({
      scenes: [
        { id: 'graveyard', rev: 2, author: 'kevin', updatedAt: '2026-11-20T00:00:00.000Z', agents: {} },
        {
          id: 'goblin-cave',
          rev: 4,
          author: 'agent:1212',
          updatedAt: '2026-11-21T00:00:00.000Z',
          ticket: '1208',
          agents: { '1208': 1, '1212': 4 },
        },
      ],
    });
    await renderStrip('/g/dusk-helm?mode=edit&scene=graveyard&rev=2');
    expect(screen.getByRole('button', { name: 'Graveyard, changed by you, revision 2' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    /* An agent's scene names the ticket that started it, so Kevin can tell whose prototype it was. */
    expect(
      screen.getByRole('button', { name: 'Goblin cave, changed by an agent, revision 4, from ticket 1208' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'New scene' })).toBeDisabled();
  });

  it('says who changed each scene last and marks the one the game is showing', async () => {
    await renderStrip('/g/dusk-helm?mode=edit&scenes=fixture&scenario=lush-fields', 'dusk-helm', true);
    expect(screen.getByRole('button', { name: 'Graveyard landmark, changed by you, revision 7' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Lush fields, changed by an agent, revision 3' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Goblin cave, an agent is changing it, revision 5' }),
    ).toBeInTheDocument();
  });

  it('opens a tapped scene in the game', async () => {
    await renderStrip('/g/dusk-helm?mode=edit&scenes=fixture');
    fireEvent.click(screen.getByRole('button', { name: 'Goblin cave, an agent is changing it, revision 5' }));
    const params = new URLSearchParams(search);
    expect(params.get('scene')).toBe('goblin-cave');
    expect(params.get('scenario')).toBe('goblin-cave');
    expect(params.get('mode')).toBe('edit');
    expect(screen.getByRole('button', { name: 'Goblin cave, an agent is changing it, revision 5' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('keeps + off while the scenes are samples, since the game cannot show a blank scene yet', async () => {
    await renderStrip('/g/dusk-helm?mode=edit&scenes=fixture&scenario=lush-fields');
    expect(screen.getByRole('button', { name: 'New scene' })).toBeDisabled();
  });

  it('keeps the chips out of the edit bar group styling', async () => {
    await renderStrip('/g/dusk-helm?mode=edit&scenes=fixture');
    expect(screen.getByRole('group', { name: 'Scenes' }).parentElement).toHaveClass('scene-strip-layer');
  });

  it('starts with the chips hidden behind the map button, as Kevin picked', async () => {
    await renderStrip('/g/dusk-helm?mode=edit&scenes=fixture');
    const toggle = screen.getByRole('button', { name: 'Scenes' });
    const strip = screen.getByRole('group', { name: 'Scenes' });
    expect(toggle).toHaveClass('ogm-glass-orb', 'ogm-toggle');
    expect(strip).toHaveClass('ogm-glass-pane');
    expect(within(strip).getByRole('button', { name: 'New scene' })).toHaveClass('ogm-glass-orb');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(strip).toHaveClass('is-hidden');
    expect(strip).toHaveAttribute('inert');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(strip).not.toHaveClass('is-hidden');
    expect(strip).not.toHaveAttribute('inert');
    fireEvent.click(toggle);
    expect(strip).toHaveClass('is-hidden');
  });
});

/* Kevin, #1281: the editor starts any moment of the game, so the build's declared scenarios are chips too. */
describe('declared scenarios', () => {
  it('lists the running build’s scenarios and starts the game in the one tapped', async () => {
    render(
      <MemoryRouter initialEntries={['/g/blobs?mode=edit']}>
        <SceneStrip gameId="blobs" scenarios={['endless/wave-3', 'goo-chain']} />
        <Probe />
      </MemoryRouter>,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Endless wave 3, changed by an agent' }));
    expect(new URLSearchParams(search).get('scenario')).toBe('endless/wave-3');
    expect(screen.getByRole('button', { name: 'Endless wave 3, changed by an agent' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Goo chain, changed by an agent' })).toBeVisible();
  });

  it('keeps a build’s scenarios while it reloads, and drops them for another build', async () => {
    const strip = (build: string, scenarios?: string[]) => (
      <MemoryRouter initialEntries={['/g/blobs?mode=edit']}>
        <SceneStrip gameId="blobs" build={build} scenarios={scenarios} />
      </MemoryRouter>
    );
    const { rerender } = render(strip('b1', ['goo-chain']));
    await act(async () => {});
    rerender(strip('b1'));
    expect(screen.getByRole('button', { name: 'Goo chain, changed by an agent' })).toBeVisible();
    rerender(strip('b2'));
    expect(screen.queryByRole('button', { name: 'Goo chain, changed by an agent' })).toBeNull();
  });
});

it('opens and closes the scene chooser from the editor panel rail', async () => {
  getEditorScenes.mockResolvedValue({
    scenes: [{ id: 'crypt', rev: 1, author: 'owner', updatedAt: '2026-11-21T00:00:00Z', agents: {} }],
  });
  const view = render(
    <MemoryRouter>
      <SceneStrip gameId="game" panelOpen={false} hideToggle />
    </MemoryRouter>,
  );
  await act(async () => {});
  expect(screen.getByRole('group', { name: 'Scenes', hidden: true })).toHaveAttribute('inert');
  view.rerender(
    <MemoryRouter>
      <SceneStrip gameId="game" panelOpen hideToggle />
    </MemoryRouter>,
  );
  expect(screen.getByRole('group', { name: 'Scenes' })).not.toHaveAttribute('inert');
  expect(screen.getByRole('button', { name: /Crypt/ })).toBeVisible();
  view.rerender(
    <MemoryRouter>
      <SceneStrip gameId="game" panelOpen={false} hideToggle />
    </MemoryRouter>,
  );
  expect(screen.getByRole('group', { name: 'Scenes', hidden: true })).toHaveAttribute('inert');
});
