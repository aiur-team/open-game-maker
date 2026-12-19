import { act, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { editorApi, preview, renderGame } from './GameScreen.preview.test.fixture';

/* #3499: a New Game whose creation failed has no repo, build or checkout, so the API answers the scenery source
   with 404 game_not_created. Its owner must still reach the editor and chat, not a bare Try again. */
function noBuildGame() {
  editorApi.getDesignSnapshot.mockResolvedValue({
    rev: 0,
    buildId: editorApi.NO_BUILD_ID,
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
  editorApi.getEditorStage.mockResolvedValue({ stage: null });
}

describe('GameScreen for a game with no checkout', () => {
  it('opens the editor on an empty scene instead of the frame error, and stops polling', async () => {
    noBuildGame();
    editorApi.getScenerySource.mockRejectedValue(new ApiError(404, { error: 'game_not_created' }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = renderGame('/g/game?mode=edit');
      await waitFor(() => expect(preview.mountSceneryPreview).toHaveBeenCalled(), { timeout: 8_000 });
      const source = preview.mountSceneryPreview.mock.calls[0]![1] as { scene: { items: unknown[] } };
      expect(source.scene.items).toEqual([]);
      expect(view.container.querySelector('.screen-error')).toBeNull();
      /* Polling twice a minute (#3002) cannot give a game without a checkout any scenery. */
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      expect(editorApi.getScenerySource).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);
  /* A created game's unreadable scenery (bad file, unknown branch, offline checkout) is still an error to retry. */
  it('still shows the frame error when a created game cannot read its scenery', async () => {
    noBuildGame();
    editorApi.getScenerySource.mockRejectedValue(new ApiError(404, { error: 'scenery_source_unavailable' }));
    const view = renderGame('/g/game?mode=edit');
    await waitFor(() => expect(view.container.querySelector('.screen-error')).not.toBeNull(), { timeout: 8_000 });
    expect(preview.mountSceneryPreview).not.toHaveBeenCalled();
  });
});
