import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Link } from 'react-router';
import { expect, it } from 'vitest';

import { editorApi, host, readyPlayFrame, renderGame } from './GameScreen.test.fixture';

const released = { available: true, modified: true, value: { gameId: 'game', buildId: 'build', id: 'release' } };
const starts = () => host.mountGameFrame.mock.calls.map(([options]) => (options as { build?: string }).build);

// #5067: the editor closed and opened again once the app knew that its build was the released one.
it('starts the game once where its build is the released one', async () => {
  editorApi.getOptionalPublished.mockResolvedValue(released);
  renderGame('/g/game?mode=edit');
  await waitFor(() => expect(starts()).toEqual(['published']));
  await act(async () => {});
  expect(starts()).toEqual(['published']);
});

it('goes on where that answer comes late, and names the release on its saves from then on', async () => {
  let answer!: (value: typeof released) => void;
  editorApi.getOptionalPublished.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
  editorApi.putSave.mockResolvedValue({ revision: 1 });
  renderGame('/g/game');
  await readyPlayFrame(undefined, true);
  await waitFor(() => expect(host.controller.onSaveWrite).toHaveBeenCalled());
  await act(async () => answer(released));
  expect(starts()).toEqual(['draft']);
  const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
  host.controller.onSaveWrite.mock.calls.at(-1)![0](save);
  await waitFor(() => expect(editorApi.putSave.mock.lastCall![4]).toMatchObject({ releaseId: 'release' }));
});

it('goes on while somebody publishes the build that runs', async () => {
  editorApi.getOptionalPublished.mockResolvedValue({ available: false });
  renderGame('/g/game?mode=edit');
  await waitFor(() => expect(starts()).toEqual(['draft']));
  await act(async () => {});
  editorApi.getOptionalPublished.mockResolvedValue(released);
  const asked = editorApi.getOptionalPublished.mock.calls.length;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(editorApi.getOptionalPublished.mock.calls.length).toBeGreaterThan(asked);
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(starts()).toEqual(['draft']);
});

it('goes on as the released build from Play into the editor', async () => {
  editorApi.getOptionalPublished.mockResolvedValue(released);
  editorApi.getBuildDesign.mockImplementation(async () => editorApi.getDesignSnapshot());
  renderGame('/g/game?mode=play', undefined, { routeProbe: <Link to="/g/game?mode=edit">Into the editor</Link> });
  await waitFor(() => expect(starts().at(-1)).toBe('published'));
  const drafts = editorApi.getDesignSnapshot.mock.calls.length;
  fireEvent.click(screen.getByRole('link', { name: 'Into the editor' }));
  await waitFor(() => expect(editorApi.getDesignSnapshot.mock.calls.length).toBeGreaterThan(drafts));
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(new Set(starts())).toEqual(new Set(['published']));
});
