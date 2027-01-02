import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useCarriedMusic } from '../../features/editor/carried-music';
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { host, music, readyPlayFrame, renderGame } from './GameScreen.test.fixture';

const appMusic = () => music.set.mock.calls.at(-1)?.[0] as string | undefined;
const gameMusicOff = () => host.controller.setEditorMusicMuted.mock.calls.at(-1)?.[0] as boolean | undefined;
const press = (name: 'Play' | 'Edit') =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}$`) })));

/* A song somebody changed in the editor has to be heard where they try it. */
it('gives the music to the game while it plays in the editor, and takes it back on Edit', async () => {
  renderGame('/g/game?mode=edit');
  await readyPlayFrame(undefined, true, [], false);
  const load = { phase: 'ready' as const, loaded: 1, total: 1, done: true };
  act(() => {
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({ bridgeState: 'ready', dropped: 0, firstFrame: true, load });
  });
  await waitFor(() => expect(screen.getByRole('button', { name: /^Play$/ })).toBeEnabled());
  await waitFor(() => expect(appMusic()).toBe('editor'));
  expect(gameMusicOff()).toBe(true);

  await press('Play');
  await waitFor(() => expect(appMusic()).toBe('off'));
  expect(gameMusicOff()).toBe(false);
  expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit');

  /* A track that goes on from the panel is the only music, whichever of the two the game screen hears of first. */
  act(() => useCarriedMusic.setState(true, true));
  expect(gameMusicOff()).toBe(true);
  act(() => useCarriedMusic.setState(false, true));
  expect(gameMusicOff()).toBe(false);

  /* Mute in the editor's menu reaches the game that plays there. */
  act(() => void saveSettings({ ...loadSettings(), mute: true }));
  expect(host.controller.setEditorMusicMuted.mock.calls.at(-1)).toMatchObject([false, { mute: true }]);
  act(() => void saveSettings({ ...loadSettings(), mute: false }));
  expect(host.controller.setEditorMusicMuted.mock.calls.at(-1)).toMatchObject([false, { mute: false }]);

  await press('Edit');
  await waitFor(() => expect(appMusic()).toBe('editor'));
  expect(gameMusicOff()).toBe(true);
});
