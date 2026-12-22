import { expect, it, onTestFinished } from 'vitest';
import { readGames, saveGames } from './gamesCache';
import type { DisplayImage } from './types';

it('keeps private media URL grants out of persistent snapshots', () => {
  const base = 'https://games.example.test/m/game/build/token/media';
  const image: DisplayImage = {
    width: 390,
    height: 844,
    sources: {
      avif: [{ width: 390, path: `${base}/tile.avif` }],
      webp: [{ width: 390, path: `${base}/tile.webp` }],
      png: [{ width: 390, path: `${base}/tile.png` }],
    },
  };
  const userId = 'media-cache-user';
  const storageKey = `ogm.games.v2.${userId}`;
  onTestFinished(() => localStorage.removeItem(storageKey));
  saveGames(userId, [
    {
      id: 'game',
      ownerId: 'owner',
      title: 'Game',
      repo: null,
      createdAt: '',
      logoUrl: '/logo.png',
      coverUrl: `${base}/thumbnail.png`,
      coverImage: image,
      trailerUrl: `${base}/trailer-landscape.mp4`,
      slotImages: { tile: { 'phone-portrait': image } },
    },
  ]);
  expect(localStorage.getItem(storageKey)).not.toContain('/m/game/build/token/');
  expect(readGames(userId)?.[0]).toMatchObject({ id: 'game', logoUrl: '/logo.png' });
});
