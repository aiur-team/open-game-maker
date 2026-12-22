import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { editorApi, host, renderGame, session } from './GameScreen.test.fixture';

/* The app checks the account every 30 seconds. A creator whose connection died during a load kept an empty loading
   screen: the failed check took the game away, and nothing was left that could give up (#3767). */
it('ends the loading screen with Try again when the account check fails, and loads the game once it succeeds', async () => {
  const { container } = renderGame();
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
  const designReads = editorApi.getDesignSnapshot.mock.calls.length;
  session.meError = true;
  // Any new state renders the screen again, as the failed check itself does.
  act(() => host.mountGameFrame.mock.calls[0]?.[0]?.onState?.({ bridgeState: 'connecting', dropped: 0 }));

  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(container.querySelector('.game-loading-layer')).toBeNull();

  fireEvent.click(retry);
  await act(async () => {
    await Promise.resolve();
  });
  // Without the check there is still no design to ask for.
  expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(designReads);

  session.meError = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});
