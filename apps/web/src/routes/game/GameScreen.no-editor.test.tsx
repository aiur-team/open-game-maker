import { act, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { editorApi, preview, renderGame } from './GameScreen.preview.test.fixture';

/* Kevin 2026-12-20 (#3499): a game still being created, or whose creation failed, shows a coming-soon state in the editor view, not an
   empty generated scene or a bare Try again, and its owner can still open the chat to say what the editor should do. */
function noBuildGame(game: Record<string, unknown> = {}) {
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'QA Review', canEdit: true, ownerId: 'owner', ...game });
  editorApi.getDesignSnapshot.mockResolvedValue({
    rev: 0,
    buildId: editorApi.NO_BUILD_ID,
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
}
const emptyScene = {
  version: 1,
  items: [],
  terrain: [],
  lighting: 'warm-forest',
  camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
};

async function expectComingSoon(container: HTMLElement) {
  await waitFor(() => expect(container.querySelector('.game-loading-coming-soon')).not.toBeNull(), { timeout: 8_000 });
  expect(container.querySelector('.game-loading-layer')).toHaveAttribute('data-coming-soon');
  expect(container.querySelector('.game-loading-progress')).toBeNull();
  expect(container.querySelector('.screen-error')).toBeNull();
  expect(container.querySelector('.edit-workspace-chat-bubble')).not.toBeNull();
  expect(container.querySelector('[role="group"][aria-label="Mode"]')).toBeNull();
  expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
}

describe('GameScreen editor for a game with no editor yet', () => {
  for (const creationStatus of ['creating', 'failed']) {
    it(`shows coming soon for a game whose creation is ${creationStatus}, without asking for its scenery`, async () => {
      noBuildGame({ creationStatus });
      const view = renderGame('/g/game?mode=edit');
      await expectComingSoon(view.container);
      /* The game's own state decides it; no scenery or stage request fails into it. */
      expect(editorApi.getScenerySource).not.toHaveBeenCalled();
      expect(editorApi.getEditorStage).not.toHaveBeenCalled();
    });
  }
  it('opens the editor once a game being created is ready', async () => {
    noBuildGame({ creationStatus: 'creating' });
    editorApi.getScenerySource.mockResolvedValue({ scene: emptyScene, assets: [] });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = renderGame('/g/game?mode=edit');
      await expectComingSoon(view.container);
      editorApi.getGame.mockResolvedValue({
        id: 'game',
        title: 'QA Review',
        canEdit: true,
        ownerId: 'owner',
        creationStatus: 'ready',
      });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled(), { timeout: 8_000 });
      expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);
  /* Play has no coming-soon state: a game without a build still reports that it cannot load. */
  it('keeps the load error in play for a game whose creation failed', async () => {
    noBuildGame({ creationStatus: 'failed' });
    editorApi.getScenerySource.mockRejectedValue(new ApiError(404, { error: 'scenery_source_unavailable' }));
    const view = renderGame('/g/game');
    await waitFor(() => expect(view.container.querySelector('.screen-error')).not.toBeNull(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
  });
  /* An empty scene still takes terrain, lighting and placement requests, so a created game keeps its editor. */
  it('still opens the scene editor for a created game without a build', async () => {
    noBuildGame({ creationStatus: 'ready' });
    editorApi.getScenerySource.mockResolvedValue({ scene: emptyScene, assets: [] });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
  });
  it('still shows the load error when a created game cannot read its scenery', async () => {
    noBuildGame({ creationStatus: 'ready' });
    editorApi.getScenerySource.mockRejectedValue(new ApiError(404, { error: 'scenery_source_unavailable' }));
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(view.container.querySelector('.screen-error')).not.toBeNull(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
  });
});
