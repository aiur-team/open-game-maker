import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Link } from 'react-router';
import { expect, it } from 'vitest';

import { editorApi, host, music, renderGame } from './GameScreen.test.fixture';

/* A creator opens a game's assets or versions from the games list, where nobody is playing it. The game used to start
   behind that page all the same: its loading music played, and leaving the tab paused the next game (#3645). */
function open(page: string) {
  const links = (
    <>
      <Link to="/g/game?mode=play">Play</Link>
      <Link to={page}>Page</Link>
    </>
  );
  renderGame(page, undefined, { routeProbe: links });
}
const lastMusic = () => music.set.mock.calls.at(-1)?.[0];

it.each(['/g/game/assets', '/g/game/versions'])(
  'runs a game and its music only while it is played, not behind %s',
  async (page) => {
    open(page);
    await waitFor(() => expect(editorApi.getDesignSnapshot).toHaveBeenCalled());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect.soft(host.mountGameFrame).not.toHaveBeenCalled();
    expect.soft(music.set).not.toHaveBeenCalledWith('loading', expect.anything(), null);

    fireEvent.click(screen.getByRole('link', { name: 'Play' }));
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledOnce());
    expect(lastMusic()).toBe('loading');

    fireEvent.click(screen.getByRole('link', { name: 'Page' }));
    await waitFor(() => expect(host.controller.dispose).toHaveBeenCalledOnce());
    expect(lastMusic()).toBe('off');
  },
);

it('does not pause the next game when the tab is left on such a page', async () => {
  open('/g/game/assets');
  await screen.findByTestId('menu-controls');
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(screen.queryByRole('group', { name: 'Menu' })).toBeNull();
});
