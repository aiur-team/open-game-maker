import { waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { editorApi, host, renderGame } from './GameScreen.test.fixture';

/* #3499: the games list holds its entry until the editor can show something; the coming-soon state counts. */
it('releases the games list entry onto the coming-soon editor of a game being created', async () => {
  editorApi.getGame.mockResolvedValue({
    id: 'game',
    title: 'Moon Garden',
    ownerId: 'owner',
    canEdit: true,
    creationStatus: 'creating',
  });
  editorApi.getDesignSnapshot.mockResolvedValue({
    rev: 0,
    buildId: editorApi.NO_BUILD_ID,
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
  const ready = vi.fn();
  const view = renderGame('/g/game?mode=edit', undefined, { holdingList: true, onEntryReady: ready });
  await waitFor(() => expect(ready).toHaveBeenCalledWith('ready'), { timeout: 10_000 });
  expect(view.container.querySelector('.game-loading-coming-soon')).not.toBeNull();
  expect(host.mountGameFrame).not.toHaveBeenCalled();
}, 20_000);
