import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenuControls, type GameMenuControls } from '../../app/GameMenu';
import { PlatformHud } from './PlatformHud';
import { frameHarness, saveContext } from './PlatformHud.test-fixture';

function GameActions({ controls }: { controls: GameMenuControls }) {
  useGameMenuControls(controls);
  return null;
}

afterEach(cleanup);

it.each([false, true])('shares a moment from More with playerOnly=%s', (playerOnly) => {
  const share = vi.fn();
  const controls = {
    actions: [{ id: 'snapshot', label: 'Share this moment', icon: 'link', onSelect: share }],
    extras: [],
  };
  render(
    <GameMenuProvider>
      <GameActions controls={controls} />
      <PlatformHud
        build="draft"
        frame={frameHarness().frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves={false}
        playerOnly={playerOnly}
        onResume={vi.fn()}
      />
    </GameMenuProvider>,
  );
  expect(screen.queryByRole('button', { name: 'Share this moment' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'More' }));

  const more = screen.getByRole('dialog', { name: 'More' });
  fireEvent.click(within(more).getByRole('button', { name: 'Share this moment' }));
  expect(share).toHaveBeenCalledOnce();
});
