import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router';

import { ApiError } from '../../../lib/api/client';

const getEditorScenes = vi.hoisted(() => vi.fn());
const createEditorScene = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ getEditorScenes, createEditorScene }));

import { canCreateScene, loadScenes, newScene, sceneEditorPath } from './scene-source';
import { SceneStrip } from './SceneStrip';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  getEditorScenes.mockReset();
  createEditorScene.mockReset();
  getEditorScenes.mockRejectedValue(new Error('scenery_source_unavailable'));
});

let search = '';
function Probe() {
  search = useLocation().search;
  return null;
}

async function renderStrip(entry: string, gameId = 'dusk-helm') {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <SceneStrip gameId={gameId} />
      <Probe />
    </MemoryRouter>,
  );
  await act(async () => {});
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

  it('distinguishes an unavailable scene list from a game with no scenes', async () => {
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

  it('keeps + off until the editor can write a scene, so a new chip never vanishes on reload', () => {
    expect(canCreateScene()).toBe(false);
  });

  it('makes a new scene the creator owns, without reusing an id', () => {
    expect(newScene([{ id: 'scene-2', title: 'Scene 2', rev: 1, author: 'agent:9' }])).toEqual({
      id: 'scene-3',
      title: 'Scene 3',
      rev: 0,
      author: 'kevin',
    });
  });
});

describe('SceneStrip', () => {
  it('allows creation when an unavailable scene list recovers', async () => {
    vi.useFakeTimers();
    getEditorScenes.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ scenes: [] });
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen />
      </MemoryRouter>,
    );
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'New scene' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'New scene' }));
    expect(createEditorScene).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByRole('button', { name: 'New scene' })).toBeEnabled();
  });
  it('aborts a stalled scene list and retries before allowing creation', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    getEditorScenes
      .mockImplementationOnce((_gameId: string, requestSignal: AbortSignal) => {
        signal = requestSignal;
        return new Promise((_resolve, reject) =>
          requestSignal.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      })
      .mockResolvedValue({ scenes: [] });
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13_000);
    });
    expect(signal?.aborted).toBe(true);
    expect(getEditorScenes).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'New scene' })).toBeEnabled();
  });
  it('recovers a scene when creation commits but its response stalls', async () => {
    vi.useFakeTimers();
    getEditorScenes.mockResolvedValueOnce({ scenes: [] }).mockResolvedValue({
      scenes: [{ id: 'scene-1', rev: 1, author: 'kevin', updatedAt: '2026-12-12T00:00:00Z', agents: {} }],
    });
    let signal: AbortSignal | undefined;
    createEditorScene.mockImplementation((_game: string, _scene: string, requestSignal?: AbortSignal) => {
      signal = requestSignal;
      return new Promise(() => {});
    });
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen />
      </MemoryRouter>,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'New scene' }));
    expect(screen.getByRole('button', { name: 'New scene' })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Scene 1, changed by you, revision 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New scene' })).toBeEnabled();
  });
  it('creates and opens a persisted scene for a 3D game', async () => {
    getEditorScenes.mockResolvedValue({ scenes: [] });
    createEditorScene.mockResolvedValue({ rev: 1 });
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen />
        <Probe />
      </MemoryRouter>,
    );
    const button = await screen.findByRole('button', { name: 'New scene' });
    await act(async () => {});
    expect(button).toBeEnabled();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(createEditorScene).toHaveBeenCalledWith('game', 'scene-1', expect.any(AbortSignal));
    expect(new URLSearchParams(search).get('scene')).toBe('scene-1');
    expect(screen.getByRole('button', { name: 'Scene 1, changed by you, revision 1' })).toBeInTheDocument();
  });
  it('chooses another id when a scene was reserved after the list loaded', async () => {
    getEditorScenes.mockResolvedValue({ scenes: [] });
    createEditorScene
      .mockRejectedValueOnce(new ApiError(409, { error: 'scene_conflict' }))
      .mockResolvedValue({ rev: 1 });
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen />
        <Probe />
      </MemoryRouter>,
    );
    await act(async () => {});
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'New scene' }));
    });
    expect(createEditorScene.mock.calls).toEqual([
      ['game', 'scene-1', expect.any(AbortSignal)],
      ['game', 'scene-2', expect.any(AbortSignal)],
    ]);
    expect(new URLSearchParams(search).get('scene')).toBe('scene-2');
    expect(screen.getByRole('button', { name: 'Scene 2, changed by you, revision 1' })).toBeInTheDocument();
  });
  it('keeps + off for a 3D game until the editor can load a saved scene', async () => {
    getEditorScenes.mockResolvedValue({ scenes: [] });
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen canCreate={false} />
      </MemoryRouter>,
    );
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'New scene' })).toBeDisabled();
  });
  it('reloads the open saved scene when its chip is tapped again, and drops a pinned revision for another scene', async () => {
    getEditorScenes.mockResolvedValue({
      scenes: [
        { id: 'graveyard', rev: 2, author: 'kevin', updatedAt: '2026-11-20T00:00:00.000Z', agents: {} },
        { id: 'cellar', rev: 1, author: 'kevin', updatedAt: '2026-11-21T00:00:00.000Z', agents: {} },
      ],
    });
    const onReselect = vi.fn();
    render(
      <MemoryRouter initialEntries={['/g/game?mode=edit&scene=graveyard&rev=2']}>
        <SceneStrip gameId="game" dimension="3d" panelOpen onReselect={onReselect} />
        <Probe />
      </MemoryRouter>,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Graveyard, changed by you, revision 2' }));
    expect(onReselect).toHaveBeenCalledOnce();
    expect(new URLSearchParams(search).get('rev')).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Cellar, changed by you, revision 1' }));
    expect(onReselect).toHaveBeenCalledOnce();
    const params = new URLSearchParams(search);
    expect(params.get('scene')).toBe('cellar');
    expect(params.get('rev')).toBeNull();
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
    await renderStrip('/g/dusk-helm?mode=edit&scenes=fixture&scenario=lush-fields');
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
