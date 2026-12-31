import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { capability, editorApi, host, renderGame, session } from './GameScreen.test.fixture';
import { PlayFailure } from './PlayFailure';

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{`${pathname}${search}`}</output>;
}
const open = (entry: string) => renderGame(entry, undefined, { routeProbe: <Address /> });
const address = () => screen.getByTestId('address').textContent;
const refuse = (error: Error) => {
  for (const read of ['getGame', 'getDesignSnapshot', 'getOptionalPublished'] as const)
    editorApi[read].mockRejectedValue(error);
};

it.each([
  [403, 'private_game', 'You don’t have access to this game.'],
  [404, 'game_not_found', 'This link doesn’t point at a game.'],
])('says what the short address says when the server answers %i', async (status, error, words) => {
  refuse(new ApiError(status, { error }));
  for (const entry of ['/g/game?mode=edit', '/g/game?mode=play', '/g/game/versions']) {
    const view = open(entry);
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Your games' })).toHaveAttribute('href', '/all');
    /* It stands where the failure's own button stands, and looks like it. */
    expect(screen.getByRole('link', { name: 'Your games' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(screen.getByText(words).parentElement).toHaveClass('screen-error');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    view.unmount();
  }
});

it('keeps Try again when the server fails instead of refusing', async () => {
  refuse(new ApiError(500, { error: 'internal' }));
  open('/g/game?mode=edit');
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
  expect(screen.queryByText(/access to this game/)).toBeNull();
});

it('changes from a failure to a refusal and back when the server does', () => {
  const failure = (error?: Error) => (
    <MemoryRouter>
      <PlayFailure game={{ title: '' }} accessError={error} onRetry={vi.fn()} />
    </MemoryRouter>
  );
  const view = render(failure());
  view.rerender(failure(new ApiError(403, { error: 'private_game' })));
  expect(screen.getByText('You don’t have access to this game.')).toBeVisible();
  view.rerender(failure());
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
});

it.each([
  ['player', 'assets'],
  ['creator', 'assets'],
  ['creator', 'versions'],
] as const)('sends a %s who may only play from the game’s %s page to the game', async (role, page) => {
  capability.creator = role === 'creator';
  session.capability = role;
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', canEdit: false });
  open(`/g/game/${page}`);
  await waitFor(() => expect(address()).toBe('/g/game?mode=play'));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  expect(screen.queryByText('Versions')).toBeNull();
  expect(screen.queryByTestId('catalogue-child')).toBeNull();
});

it.each(['/g/game?mode=edit', '/g/game/versions'])(
  'shows a loader while the game’s answer is out: %s',
  async (entry) => {
    let answer: (game: unknown) => void = () => {};
    editorApi.getGame.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    open(entry);
    expect(await screen.findByText('Loading…')).toHaveRole('status');
    await act(async () => answer({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: true }));
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    expect(address()).toBe(entry);
  },
);
