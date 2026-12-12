import { expect, it } from 'vitest';
import type { Page } from 'playwright';
import { gameFrame } from '../src/browser.js';

it('locates the authenticated opaque game frame in the app shell', async () => {
  const app = { url: () => 'https://app.example.test/g/game' };
  const game = { url: () => 'https://games.example.test/frame-bootstrap/game/build/index.html' };
  const page = { frames: () => [app, game] } as unknown as Page;
  expect(await gameFrame(page, 'https://app.example.test', 10)).toBe(game);
});

it('locates a legacy opaque game frame for hosted checks only', async () => {
  const app = { url: () => 'https://app.example.test/g/game' };
  const game = { url: () => `https://games.example.test/d/game/build/${'x'.repeat(43)}/index.html` };
  const page = {
    frames: () => [app, game],
    url: app.url,
    getByText: () => ({ first: () => ({ isVisible: async () => false }) }),
  } as unknown as Page;

  await expect(gameFrame(page, 'https://app.example.test', 0)).rejects.toThrow('mounted no game frame');
  await expect(gameFrame(page, 'https://app.example.test', 0, { allowLegacy: true })).resolves.toBe(game);
});

it('locates only the selected games origin, game and build for hosted QA', async () => {
  const frames = [
    'https://other.example.test/frame-bootstrap/game/build/index.html',
    'https://games.example.test/frame-bootstrap/other/build/index.html',
    'https://games.example.test/frame-bootstrap/game/current/index.html',
    `https://games.example.test/d/game/build/${'x'.repeat(43)}/index.html`,
    'https://games.example.test/frame-bootstrap/game/build/index.html',
  ].map((url) => ({ url: () => url }));
  const page = { frames: () => frames } as unknown as Page;
  const expectedBuildUrl = 'https://games.example.test/g/game/build/?scenario=night';

  await expect(gameFrame(page, 'https://app.example.test', 0, { expectedBuildUrl })).resolves.toBe(frames[4]);
  await expect(gameFrame(page, 'https://app.example.test', 0, { expectedBuildUrl, allowLegacy: true })).resolves.toBe(
    frames[3],
  );
});
