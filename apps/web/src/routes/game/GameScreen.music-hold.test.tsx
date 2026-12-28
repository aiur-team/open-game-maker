import { act, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';

import { host, music, renderGame } from './GameScreen.test.fixture';

/* A loading game has the line to itself: the app's own music downloads wait for its first frame (#4516). */
beforeEach(() => {
  music.hold.mockClear();
  music.release.mockClear();
});

const show = () =>
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({
      bridgeState: 'ready',
      dropped: 0,
      firstFrame: true,
      load: { phase: 'ready', loaded: 1, total: 1, done: true },
    }),
  );

it('holds the app music downloads from the moment a game opens until its first frame', async () => {
  renderGame();
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  expect(music.hold).toHaveBeenCalledTimes(1);
  expect(music.release).not.toHaveBeenCalled();
  show();
  await waitFor(() => expect(music.release).toHaveBeenCalledTimes(1));
});

it('lets them go when the player leaves a game that never showed', async () => {
  const view = renderGame();
  await waitFor(() => expect(music.hold).toHaveBeenCalled());
  view.unmount();
  expect(music.release).toHaveBeenCalledTimes(1);
});

it('lets them go when the game fails to load', async () => {
  renderGame();
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({ bridgeState: 'error', dropped: 0, error: 'boom' }));
  await waitFor(() => expect(music.release).toHaveBeenCalledTimes(1));
});
