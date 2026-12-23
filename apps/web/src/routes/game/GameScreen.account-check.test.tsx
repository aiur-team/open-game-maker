import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { editorApi, host, renderGame, session } from './GameScreen.test.fixture';

const lost = new TypeError('Failed to fetch');
const refused = new ApiError(403, { error: 'forbidden' });

async function openGame(entry?: string, until = () => expect(host.mountGameFrame).toHaveBeenCalledTimes(1)) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = renderGame(entry, client);
  await waitFor(until);
  let checks = 0;
  return {
    container,
    /** The next 30-second check of the account ends with this error, or with a good answer. */
    check: (error?: Error) =>
      act(async () => {
        session.meError = error !== undefined;
        session.meErrorValue = error;
        // A new title renders the screen again, as the check itself does.
        const title = `Goblin Cellar ${(checks += 1)}`;
        client.setQueryData(['game', 'game', 'owner', undefined], (game: object | undefined) => ({ ...game, title }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      }),
  };
}

/* The app checks the account every 30 seconds. A refused check during a load took the game away and left an empty
   loading screen, and nothing was left that could give up (#3767). */
it('ends the loading screen with Try again when the account check fails, and loads the game once it succeeds', async () => {
  const { container, check } = await openGame();
  const designReads = editorApi.getDesignSnapshot.mock.calls.length;
  await check(refused);

  expect(container.querySelector('.game-loading-layer')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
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

/* The request for the design has no time limit. When it hangs, the account check is the first to notice. */
it.each(['/g/game', '/g/game?mode=edit'])(
  'ends the loading screen with Try again when nothing answers before the design is here: %s',
  async (entry) => {
    const design = await editorApi.getDesignSnapshot();
    let arrive: (design: unknown) => void = () => {};
    editorApi.getDesignSnapshot.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    const asked = editorApi.getDesignSnapshot.mock.calls.length;
    const { container, check } = await openGame(entry, () =>
      expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(asked + 1),
    );
    await check(lost);
    expect(container.querySelector('.game-loading-layer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(session.askMe).toHaveBeenCalled();

    await check();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    arrive(design);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
  },
);

/* One check without an answer closed the editor. The creator lost the running game, Undo, changes still in line and
   what they had typed in the chat (#3656). */
it('keeps the editor and its game open while checks get no answer', async () => {
  const { container, check } = await openGame('/g/game?mode=edit');
  await waitFor(() => expect(editorApi.acquireLease).toHaveBeenCalledTimes(1));

  for (const error of [lost, new ApiError(500, {}), new Error('Request timed out'), undefined]) {
    await check(error);
    expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  }
  expect(host.controller.dispose).not.toHaveBeenCalled();
  expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  expect(editorApi.releaseLease).not.toHaveBeenCalled();
});

/* The page reads the design again once the browser is back online. It started the game and the session again, and the
   edits that waited for the server were lost with it (#3911). */
it('keeps the editor and its game open when the connection is back and the design has changed', async () => {
  await openGame('/g/game?mode=edit');
  await waitFor(() => expect(editorApi.openTransactionStream).toHaveBeenCalledTimes(1));
  const changed = { ...((await editorApi.getDesignSnapshot()) as object), rev: 5 };
  editorApi.getDesignSnapshot.mockClear().mockResolvedValue(changed);
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(1));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

  expect(editorApi.acquireLease).toHaveBeenCalledTimes(1);
  expect(editorApi.releaseLease).not.toHaveBeenCalled();
  expect(host.controller.dispose).not.toHaveBeenCalled();
  expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
});

it.each(['/g/game', '/g/game?mode=edit'])(
  'opens neither the game nor the editor before a first good answer: %s',
  async (entry) => {
    session.meError = true;
    session.meErrorValue = lost;
    editorApi.getGame.mockRejectedValue(lost);
    const { container } = renderGame(entry, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(container.querySelector('.is-editing')).toBeNull();
    expect(host.mountGameFrame).not.toHaveBeenCalled();
    expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
    expect(editorApi.acquireLease).not.toHaveBeenCalled();
  },
);

it('closes the editor when a check is refused, and a lost connection after it brings nothing back', async () => {
  const { container, check } = await openGame('/g/game?mode=edit');
  expect(container.querySelector('.game-screen.is-editing')).toBeVisible();

  for (const error of [refused, lost]) {
    await check(error);
    expect(container.querySelector('.game-screen.is-editing')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  }
  expect(host.controller.dispose).toHaveBeenCalled();
});
