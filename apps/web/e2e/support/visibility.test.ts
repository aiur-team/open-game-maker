// @vitest-environment node
import type { Page } from '@playwright/test';
import { expect, it, vi } from 'vitest';
import { bridgeOrigin, gameFrame, setHidden } from './visibility';

it('sends visibility changes to the app and authenticated game frame', async () => {
  const shell = { evaluate: vi.fn() };
  const game = { url: () => `${bridgeOrigin}/frame-bootstrap/game/build/index.html`, evaluate: vi.fn() };
  const page = { frames: () => [game], mainFrame: () => shell } as unknown as Page;
  expect(gameFrame(page)).toBe(game);
  await setHidden(page, true);
  expect(shell.evaluate).toHaveBeenCalledWith(expect.any(Function), true);
  expect(game.evaluate).toHaveBeenCalledWith(expect.any(Function), true);
});
