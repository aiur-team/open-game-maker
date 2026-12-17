import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SaveData, SaveSlot } from '@ogm/contracts/browser';

import { PlatformHud } from './PlatformHud';
import { frameHarness, openSettingsSection, saveContext } from './PlatformHud.test-fixture';

afterEach(cleanup);

const cloud: SaveSlot = {
  userId: 'player',
  gameId: 'game',
  slotId: 'auto',
  kind: 'auto',
  headRevision: 4,
  status: 'ok',
};

function renderRecovery() {
  const harness = frameHarness();
  const restored = { saveSchemaVersion: 1, data: new Uint8Array([1, 2, 3]) };
  let finishRead!: (save: SaveData<unknown>) => void;
  const read = vi.fn(() => new Promise<SaveData<unknown>>((resolve) => (finishRead = resolve)));
  const recovery = {
    snapshot: vi.fn().mockResolvedValue({ cloud, local: [], legacy: [] }),
    read,
    confirmCloud: vi.fn().mockResolvedValue(undefined),
    confirmLocal: vi.fn(),
    exportCopy: vi.fn(),
    discard: vi.fn(),
    inspectFile: vi.fn(),
    importCopy: vi.fn(),
    attributeLegacy: vi.fn(),
  };
  const write = vi.fn();
  const restart = vi.fn(async (_save: SaveData<unknown>, confirm: () => Promise<void>) => confirm());
  render(
    <PlatformHud
      build="published"
      frame={harness.frame}
      gameId="game"
      gameTitle="Imported game"
      paused
      saves
      saveContext={saveContext}
      saveRecovery={{ accountLabel: 'player@example.test', restart }}
      saveApi={{
        recovery,
        list: vi.fn().mockResolvedValue({ available: true, value: { slots: [cloud] } }),
        read: vi.fn(),
        write,
      }}
      onResume={vi.fn()}
    />,
  );
  return { harness, restored, recovery, write, restart, finishRead: () => finishRead(restored) };
}

it('loads the selected imported cloud revision without replacing either copy during restore', async () => {
  const test = renderRecovery();
  await openSettingsSection('Saves');
  fireEvent.click(await screen.findByRole('button', { name: /^load/i }));
  await waitFor(() => expect(test.recovery.read).toHaveBeenCalledWith({ kind: 'cloud', revision: 4 }));
  expect(test.recovery.confirmCloud).not.toHaveBeenCalled();
  act(() => test.harness.saveWrite({ saveSchemaVersion: 1, data: { beforeRestore: true } }));
  await act(async () => test.finishRead());
  expect(test.restart).toHaveBeenCalledWith(test.restored, expect.any(Function));
  expect(test.harness.frame.restoreSave).not.toHaveBeenCalled();
  expect(test.recovery.confirmCloud).toHaveBeenCalledWith(test.restored, 4);
  expect(test.write).not.toHaveBeenCalled();
});
