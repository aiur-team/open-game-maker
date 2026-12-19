import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { PlatformHud } from './PlatformHud';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// #3405: the game's Accessibility text size reaches only that game; the app's Text size never reaches it.
it('sends the game its own text size and leaves the app text size alone', async () => {
  saveSettings({ ...loadSettings(), textScale: 1.5 });
  const stop = () => vi.fn(() => vi.fn());
  const frame = {
    onEvent: stop(),
    onSaveLoadError: stop(),
    onSaveWrite: stop(),
    pause: vi.fn(),
    resume: vi.fn(),
    setSettings: vi.fn(),
  };
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={frame as never}
        gameId="game"
        paused
        saveContext={{ branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' }}
        saves={false}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  await waitFor(() => expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ textScale: 1 })));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByText('Accessibility'));
  fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), { target: { value: '1.75' } });
  await waitFor(() => expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ textScale: 1.75 })));
  expect(loadSettings().textScale).toBe(1.5);
});
