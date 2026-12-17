import { waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { host, playerSave, renderGame } from './GameScreen.test.fixture';

it('opens fresh QA play without starting the player save client', async () => {
  renderGame('/g/game?mode=play&test=1&fresh=1');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  expect(playerSave.start).not.toHaveBeenCalled();
});
