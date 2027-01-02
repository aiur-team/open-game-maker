import { act, waitFor } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { OWNER_ONLY_CHAT } from '../../features/build-chat/game-conversation-flag';
import { ApiError } from '../../lib/api/client';
import { editorApi, host, preview, renderGame } from './GameScreen.preview.test.fixture';

/* Kevin 2026-12-20 (#3499): a game still being created, whose creation failed, or created with nothing to edit yet shows a coming-soon state in the editor view, not an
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
  /* No chat drawer until the creator's first message: only the message bar, no bubble. */
  expect(container.querySelector('.edit-workspace-chat-bubble')).toBeNull();
  expect(container.querySelector('#edit-chat')).toHaveClass('library-composer');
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
      /* Kevin approved the hammer and anvil (2026-12-20) for a game still being created, not for a failed one. */
      expect(view.container.querySelector('.game-loading-forge') !== null).toBe(creationStatus === 'creating');
    });
  }
  /* A failed creation may be retried, so it is checked again too. */
  for (const creationStatus of ['creating', 'failed']) {
    it(`shows coming soon after a ${creationStatus} game is created without a build, and opens the editor once its first build lands`, async () => {
      noBuildGame({ creationStatus });
      editorApi.getScenerySource.mockResolvedValue({ scene: emptyScene, assets: [] });
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const view = renderGame('/g/game?mode=edit');
        await expectComingSoon(view.container);
        /* Created, but nothing to edit yet: still coming soon. */
        editorApi.getGame.mockResolvedValue({
          id: 'game',
          title: 'QA Review',
          canEdit: true,
          ownerId: 'owner',
          creationStatus: 'ready',
        });
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        await waitFor(() => expect(editorApi.getScenerySource).toHaveBeenCalled(), { timeout: 8_000 });
        await expectComingSoon(view.container);
        editorApi.getDesignSnapshot.mockResolvedValue({
          rev: 1,
          buildId: 'build',
          doc: { schemaVersion: 1, globals: {}, entities: {} },
        });
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 8_000 });
        expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
        expect(view.container.querySelector('[role="group"][aria-label="Mode"]')).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    }, 30_000);
  }
});

describe('GameScreen editor for a game that has an editor', () => {
  /* The API reports a game without a repository as failed, but a game with a build has an editor (#3502 CI). */
  it('opens the editor of a game marked failed that has a build', async () => {
    editorApi.getGame.mockResolvedValue({
      id: 'game',
      title: 'QA Review',
      canEdit: true,
      ownerId: 'owner',
      creationStatus: 'failed',
    });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
    expect(view.container.querySelector('[role="group"][aria-label="Mode"]')).not.toBeNull();
  });
  it('opens the editor of a ready game with a build', async () => {
    editorApi.getGame.mockResolvedValue({
      id: 'game',
      title: 'QA Review',
      canEdit: true,
      ownerId: 'owner',
      creationStatus: 'ready',
    });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
    expect(view.container.querySelector('[role="group"][aria-label="Mode"]')).not.toBeNull();
  });
  /* Play has no coming-soon state: a game without a build still reports that it cannot load. */
  it('keeps the load error in play for a game whose creation failed', async () => {
    noBuildGame({ creationStatus: 'failed' });
    editorApi.getScenerySource.mockRejectedValue(new ApiError(404, { error: 'scenery_source_unavailable' }));
    const view = renderGame('/g/game');
    await waitFor(() => expect(view.container.querySelector('.screen-error')).not.toBeNull(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
  });
  /* Scenery the owner already placed is something to edit, so a created game without a build keeps its scene editor. */
  it('keeps the scene editor for a created game without a build that has scenery, without polling for a build', async () => {
    noBuildGame({ creationStatus: 'ready' });
    editorApi.getScenerySource.mockResolvedValue({ scene: { ...emptyScene, items: [{ id: 'tree' }] }, assets: [] });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = renderGame('/g/game?mode=edit');
      await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled(), { timeout: 8_000 });
      expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
      const designReads = editorApi.getDesignSnapshot.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(25_000));
      /* Only the coming-soon page polls for its first build; a working scene editor is never relaunched by it. */
      expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(designReads);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);
  it('still shows the load error when a created game cannot read its scenery', async () => {
    noBuildGame({ creationStatus: 'ready' });
    editorApi.getScenerySource.mockRejectedValue(new ApiError(404, { error: 'scenery_source_unavailable' }));
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(view.container.querySelector('.screen-error')).not.toBeNull(), { timeout: 8_000 });
    expect(view.container.querySelector('.game-loading-coming-soon')).toBeNull();
  });
});

/* Only the owner may chat with a game's agent. An admin or a collaborator sees that before typing, as in play (#3791). */
describe('GameScreen editor chat of the private conversation', () => {
  it.each(['owner', 'someone-else'])('is there for the owner only, with a game of %s', async (ownerId) => {
    vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
    onTestFinished(() => void vi.unstubAllEnvs());
    editorApi.getGame.mockResolvedValue({ id: 'game', title: 'QA Review', canEdit: true, ownerId });
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled(), { timeout: 8_000 });
    const bar = () => view.container.querySelector<HTMLElement & { disabled?: boolean }>('#edit-chat aiur-composer');
    await waitFor(() => expect(bar()?.disabled ?? false).toBe(ownerId !== 'owner'));
    const isOff = bar()!.getAttribute('placeholder') === OWNER_ONLY_CHAT;
    expect(isOff).toBe(ownerId !== 'owner');
  });
});
