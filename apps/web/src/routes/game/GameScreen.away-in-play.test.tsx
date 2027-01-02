import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { host, readyPlayFrame, renderGame } from './GameScreen.test.fixture';

// A game that says the player is in play pauses when the page hides; one that says nothing goes on (#4945).
it('does not resume an away game when the global menu closes', async () => {
  renderGame();
  await readyPlayFrame();
  host.controller.state.mockReturnValue({ bridgeState: 'connecting', dropped: 0, inPlay: true } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
  await waitFor(() => expect(host.controller.pause).toHaveBeenCalled());
  host.controller.resume.mockClear();
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  fireEvent.click(screen.getByRole('button', { name: 'Global menu' }));
  expect(host.controller.resume).not.toHaveBeenCalled();
  Reflect.deleteProperty(document, 'visibilityState');
});

it('sends menu resume when an away-held game resumes after returning', async () => {
  renderGame();
  await readyPlayFrame();
  host.controller.state.mockReturnValue({ bridgeState: 'connecting', dropped: 0, inPlay: true } as never);
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

  await waitFor(() => expect(host.controller.menuResume).toHaveBeenCalledOnce());
  Reflect.deleteProperty(document, 'visibilityState');
});
