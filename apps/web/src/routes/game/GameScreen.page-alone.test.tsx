import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Link } from 'react-router';
import { expect, it } from 'vitest';

import { editorApi, host, music, renderGame, roomOverride } from './GameScreen.test.fixture';

/* A creator opens a game's assets or versions from the games list, where nobody is playing it. The game used to start
   behind that page all the same: its loading music played, and leaving the tab paused the next game (#3645). */
function open(page: string, entry = page) {
  const links = (
    <>
      <Link to={page.replace(/\/(?:assets|versions)/u, '')}>Play</Link>
      <Link to={page}>Page</Link>
    </>
  );
  renderGame(entry, undefined, { routeProbe: links });
}
const lastMusic = () => music.set.mock.calls.at(-1)?.[0];

it.each([
  ['/g/game/assets', 'getDesignSnapshot'],
  ['/g/game/versions', 'getDesignSnapshot'],
  ['/g/game/assets?build=older', 'getBuildDesign'],
] as const)('runs a game and its music only while it is played, not behind %s', async (page, design) => {
  open(page);
  await waitFor(() => expect(editorApi[design]).toHaveBeenCalled());
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect.soft(host.mountGameFrame).not.toHaveBeenCalled();
  expect.soft(music.set).not.toHaveBeenCalledWith('loading', expect.anything(), null);

  fireEvent.click(screen.getByRole('link', { name: 'Play' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledOnce());
  expect(lastMusic()).toBe('loading');

  fireEvent.click(screen.getByRole('link', { name: 'Page' }));
  await waitFor(() => expect(host.controller.dispose).toHaveBeenCalledOnce());
  expect(lastMusic()).toBe('off');
});

it('keeps the game of a room running, as its match goes on without this player looking', async () => {
  roomOverride.enabled = true;
  open('/g/game/assets?room=room-1', '/g/game?room=room-1');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  host.controller.dispose.mockClear();
  fireEvent.click(screen.getByRole('link', { name: 'Page' }));
  expect(await screen.findByTestId('catalogue-child')).toBeVisible();
  expect(host.controller.dispose).not.toHaveBeenCalled();
});

it('does not pause the next game when the tab is left on such a page', async () => {
  open('/g/game/assets');
  await screen.findByTestId('menu-controls');
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(screen.queryByRole('group', { name: 'Menu' })).toBeNull();
});
