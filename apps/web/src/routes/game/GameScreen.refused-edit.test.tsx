import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import { editorApi, host, renderGame } from './GameScreen.test.fixture';
import '../../test/loaded-editor';

const doc = (speed?: number) => ({
  schemaVersion: 1,
  globals: speed === undefined ? {} : { 'enemy.speed': speed },
  entities: {},
});
const manifest = {
  ...{ id: 'game', sdk: '^1', title: 'Game', view: 'main', dimension: '2d', saves: false, tools: [], gizmos: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  inputs: { actions: {} },
  palette: { categories: [], items: [] },
  overrides: { aliases: {}, retired: [] },
  capabilities: [],
  controls: testControls,
  editorPanels: [{ id: 'tuning', controls: ['enemy.speed'] }],
};

/* The saved design holds a speed the game refuses. */
beforeEach(() => {
  editorApi.getDesignSnapshot.mockResolvedValue({ rev: 4, buildId: 'build', doc: doc(9) });
  editorApi.getEditorBaseline.mockImplementation(() =>
    Promise.resolve({
      ...{ rev: 4 + editorApi.postTransaction.mock.calls.length, doc: doc() },
      overrides: editorApi.postTransaction.mock.calls.length ? [] : ['enemy.speed@global'],
    }),
  );
  editorApi.postTransaction.mockResolvedValue({ ok: true, rev: 5, inverseCommands: [] });
});
afterEach(() => {
  localStorage.clear();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

const mounted = () => host.mountGameFrame.mock.calls.at(-1)![0] as unknown as { design: { rev: number; doc: unknown } };

/** Open the editor on a game that refused its design, and revert the change in one of its panels. */
async function revert(editorCategories: unknown, openPanel: () => void) {
  const view = renderGame('/g/game?mode=edit');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(1));
  expect(mounted().design).toMatchObject({ rev: 4, doc: doc(9) });
  const refused = { bridgeState: 'error' as const, errorCode: 'apply_failed', error: 'refused', dropped: 0 };
  act(() =>
    host.mountGameFrame.mock.calls[0]![0]!.onState!({ ...refused, manifest: { ...manifest, editorCategories } }),
  );
  await waitFor(() => expect(host.controller.applyDesign).toHaveBeenCalled());
  await waitFor(openPanel);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Revert' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  return view;
}

async function revertAndTryAgain(...panel: Parameters<typeof revert>) {
  const { container } = await revert(...panel);
  await waitFor(() => expect(host.controller.applyDesign).toHaveBeenLastCalledWith(5, doc(), [], expect.any(Function)));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(2));
  return container;
}

it('starts the game again without the change the creator reverted in the new editor', async () => {
  localStorage.setItem('ogm.editor.shell', 'preview');
  await revertAndTryAgain(testCategories, () => fireEvent.click(screen.getByRole('button', { name: 'Settings' })));
  expect(mounted().design).toMatchObject({ rev: 5, doc: doc() });
});

const openTuning = () => fireEvent.click(screen.getByRole('button', { name: 'Tuning' }));

it('leaves today’s editor starting the game again with the design the page loaded', async () => {
  const container = await revertAndTryAgain(undefined, openTuning);
  expect(container.querySelector('.ev')).toBeNull();
  expect(mounted().design).toMatchObject({ rev: 4, doc: doc(9) });
});

it('says at once that a change is lost when the editor closes before the server is back (#3911)', async () => {
  editorApi.postTransaction.mockRejectedValue(new Error('offline'));
  const { unmount } = await revert(undefined, openTuning);
  const toasts = () => notifyState().toasts.map(({ text }) => text);
  await waitFor(() => expect(toasts()).toEqual(['Not saved yet']));
  unmount();
  expect(toasts()).toEqual(['Not saved']);
});
