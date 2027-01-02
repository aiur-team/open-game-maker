import { focusManager, QueryClient } from '@tanstack/react-query';
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { editorApi, host, renderGame } from './GameScreen.test.fixture';

const restarting = new ApiError(502, 'API unavailable');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const tryAgain = () => screen.queryByRole('button', { name: 'Try again' });
const open = (entry?: string) => {
  renderGame(entry, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return wait(100);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

/* A game opened two seconds before a restart stayed on "Try again", although the server was back at once (#3815). */
it('starts the game by itself once a restarted server answers', async () => {
  const design = (await editorApi.getDesignSnapshot()) as object;
  let answer: () => Promise<object> = () => Promise.reject(restarting);
  editorApi.getDesignSnapshot.mockImplementation(() => answer());
  await open();
  expect(tryAgain()).toBeVisible();

  // The next question is still open: the page stays as it is and does not blink.
  let refuse = () => {};
  answer = () => new Promise((_, reject) => (refuse = () => reject(restarting)));
  editorApi.getDesignSnapshot.mockClear();
  await wait(1_000);
  expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(1);
  expect(tryAgain()).toBeVisible();
  refuse();
  await wait(0);

  answer = async () => design;
  await wait(2_000);
  expect(tryAgain()).toBeNull();
  expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  editorApi.getDesignSnapshot.mockClear();
  await wait(30_000);
  expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
});

it('starts a linked build by itself too', async () => {
  const design = (await editorApi.getBuildDesign()) as object;
  editorApi.getBuildDesign.mockRejectedValue(restarting);
  await open('/g/game?build=other');
  expect(tryAgain()).toBeVisible();
  editorApi.getBuildDesign.mockResolvedValue({ ...design, buildId: 'other' });
  await wait(1_000);
  expect(tryAgain()).toBeNull();
  expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ buildId: 'other' }));
});

it.each([
  ['refused', new ApiError(403, { error: 'forbidden' })],
  ['not published', new Error('not_published')],
])('stops asking when the restarted server says that the game is %s', async (_what, answer) => {
  editorApi.getDesignSnapshot.mockRejectedValue(restarting);
  await open();
  editorApi.getDesignSnapshot.mockClear().mockRejectedValue(answer);
  await wait(60_000);
  expect(editorApi.getDesignSnapshot).toHaveBeenCalledTimes(1);
  expect(tryAgain()).toBeVisible();
});

/* A build of a review or of a room: its design is read again when the player comes back to the page. */
it('keeps a running linked build when the server restarts, and closes it on a refusal', async () => {
  const design = (await editorApi.getBuildDesign()) as object;
  editorApi.getBuildDesign.mockResolvedValue({ ...design, buildId: 'other' });
  await open('/g/game?build=other');
  expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
  const comeBack = async () => {
    editorApi.getBuildDesign.mockClear();
    await wait(11_000);
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    await wait(100);
    expect(editorApi.getBuildDesign).toHaveBeenCalled();
  };

  editorApi.getBuildDesign.mockRejectedValue(restarting);
  await comeBack();
  expect(tryAgain()).toBeNull();
  expect(host.controller.dispose).not.toHaveBeenCalled();

  editorApi.getBuildDesign.mockRejectedValue(new ApiError(404, { error: 'not_found' }));
  await comeBack();
  expect(tryAgain()).toBeVisible();
  expect(host.controller.dispose).toHaveBeenCalled();

  // No answer after a refusal brings nothing back.
  editorApi.getBuildDesign.mockRejectedValue(restarting);
  await comeBack();
  expect(tryAgain()).toBeVisible();
  expect(host.mountGameFrame).toHaveBeenCalledTimes(1);
});

/* The first page of the frame got no answer: nothing in it can ask again. */
it('loads the frame again by itself, a little later each time, when its first page did not come', async () => {
  await open();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const fail = (frame: number) =>
    act(async () =>
      host.mountGameFrame.mock.calls[frame]![0]!.onState!({
        bridgeState: 'error',
        errorCode: 'frame-bootstrap',
        error: 'The game could not start.',
        dropped: 0,
      }),
    );
  for (const [frame, wait] of [1_000, 2_000, 3_000, 5_000, 8_000].entries()) {
    await fail(frame);
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeVisible();
    expect(tryAgain()).toBeNull();
    await act(async () => void vi.advanceTimersByTime(wait - 1));
    expect(host.mountGameFrame).toHaveBeenCalledTimes(frame + 1);
    await act(async () => void vi.advanceTimersByTime(1));
    expect(host.mountGameFrame).toHaveBeenCalledTimes(frame + 2);
  }
  await fail(5);
  expect(tryAgain()).toBeVisible();
  vi.useRealTimers();
});
