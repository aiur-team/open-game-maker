import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { editorApi, host, renderGame } from './GameScreen.test.fixture';

const family = {
  ...{ id: 'pixel', label: 'Pixel', views: ['2d'], creationChoice: true, sets: [] },
  packs: [{ id: 'tiny', name: 'Tiny', thumbnailUrl: '/blobs/tiny.webp', aiGenerated: false }],
};
const crashed = { bridgeState: 'error' as const, errorCode: 'crashed', error: 'crashed', dropped: 0 };

async function openGame(entry: string, game: Record<string, unknown>) {
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Moon Garden', ownerId: 'owner', canEdit: true, ...game });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['catalog', 'style-families'], [family]);
  const { container } = renderGame(entry, client);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
  const fail = () => act(() => host.mountGameFrame.mock.calls[0]![0]!.onState!(crashed));
  return { container, fail };
}
const cover = (within: Element) => within.querySelector('.game-loading-cover img')?.getAttribute('src');

/* Kevin 2026-12-22 (#3834): "use logo + thumbnail bg blurred, never just a title text". */
it.each(['/g/game?mode=edit', '/g/game?mode=play'])(
  'keeps the logo over the blurred thumbnail when the game does not start: %s',
  async (entry) => {
    const { container, fail } = await openGame(entry, { coverUrl: '/thumbnail.png', logoUrl: '/logo.png' });
    expect(cover(container.querySelector('.game-loading-layer')!)).toBe('/thumbnail.png');
    fail();
    const failure = await screen.findByRole('alert');
    expect(cover(failure)).toBe('/thumbnail.png');
    expect(failure.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.png');
    expect(container.querySelector('.game-loading-layer')).toBeNull();
  },
);

/* A game made in New Game without a logo has no art at all, also once it is built. */
it('shows the look picked in New Game behind the name of a built game without art', async () => {
  const { container, fail } = await openGame('/g/game?mode=edit', { creationLook: 'pixel' });
  const loading = container.querySelector('.game-loading-layer')!;
  expect(cover(loading)).toBe('/blobs/tiny.webp');
  expect(loading.querySelector('.game-loading-title')).toHaveTextContent('Moon Garden');
  fail();
  const failure = await screen.findByRole('alert');
  expect(cover(failure)).toBe('/blobs/tiny.webp');
  expect(failure.querySelector('.game-loading-title')).toHaveTextContent('Moon Garden');
});
