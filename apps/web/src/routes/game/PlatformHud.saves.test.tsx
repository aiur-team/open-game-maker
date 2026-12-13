import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SaveSlot } from '@ogm/contracts/browser';

import { PlatformHud } from './PlatformHud';
import { frameHarness, openSettingsSection, saveContext } from './PlatformHud.test-fixture';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('PlatformHud manual saves', () => {
  it('waits for fresh slot heads between direct checkpoint writes', async () => {
    const test = frameHarness();
    const first = { saveSchemaVersion: 1, data: { room: 1 } };
    const second = { saveSchemaVersion: 1, data: { room: 2 } };
    const slot = { slotId: 'auto', headRevision: 1, status: 'ok' } as SaveSlot;
    const next = { available: true, value: { slots: [{ ...slot, headRevision: 2 }] } };
    let finishRefresh!: (result: typeof next) => void;
    const list = vi
      .fn()
      .mockResolvedValueOnce({ available: true, value: { slots: [slot] } })
      .mockImplementationOnce(() => new Promise((resolve) => (finishRefresh = resolve)))
      .mockResolvedValue(next);
    const write = vi.fn().mockResolvedValue(undefined);
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves
        saveApi={{ list, read: vi.fn(), write }}
        onResume={vi.fn()}
      />,
    );
    await waitFor(() => expect(test.frame.onSaveWrite).toHaveBeenCalledOnce());
    act(() => {
      test.saveWrite(first);
      test.saveWrite(second);
    });
    await waitFor(() => expect(finishRefresh).toBeTypeOf('function'));
    expect(write.mock.calls).toEqual([['game', 'auto', first, 1, saveContext]]);
    await act(async () => finishRefresh(next));
    await waitFor(() => expect(write).toHaveBeenNthCalledWith(2, 'game', 'auto', second, 2, saveContext));
  });

  it('keeps writing checkpoints when a manual load cannot read the slot', async () => {
    const test = frameHarness();
    const slot = { slotId: 'auto', headRevision: 1, status: 'ok' } as SaveSlot;
    const toast = vi.fn();
    const write = vi.fn().mockResolvedValue(undefined);
    let failRead!: (error: Error) => void;
    const read = vi.fn(() => new Promise<never>((_, reject) => (failRead = reject)));
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list: vi.fn().mockResolvedValue({ available: true, value: { slots: [slot] } }), read, write }}
        onResume={vi.fn()}
        toast={toast}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(await screen.findByRole('button', { name: 'Load' }));
    await waitFor(() => expect(read).toHaveBeenCalled());
    const checkpoint = { saveSchemaVersion: 1, data: { room: 4 } };
    act(() => test.saveWrite(checkpoint));
    await act(async () => failRead(new Error('offline')));
    expect(test.frame.restoreSave).not.toHaveBeenCalled();
    expect(test.frame.disableSaving).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('Load failed');
    await waitFor(() => expect(write).toHaveBeenCalledWith('game', 'auto', checkpoint, 1, saveContext));
  });

  it('preserves the restored autosave when an older checkpoint arrives during the slot read', async () => {
    const test = frameHarness();
    const slot = { slotId: 'auto', headRevision: 1, status: 'ok' } as SaveSlot;
    const restored = { saveSchemaVersion: 1, data: { room: 2 } };
    const write = vi.fn().mockResolvedValue(undefined);
    const onResume = vi.fn();
    let finishRead!: (save: typeof restored) => void;
    const read = vi.fn(() => new Promise<typeof restored>((resolve) => (finishRead = resolve)));
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list: vi.fn().mockResolvedValue({ available: true, value: { slots: [slot] } }), read, write }}
        onResume={onResume}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(await screen.findByRole('button', { name: 'Load' }));
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    act(() => test.saveWrite({ saveSchemaVersion: 1, data: { room: 4 }, reason: 'hidden' }));
    await act(async () => finishRead(restored));
    expect(onResume).toHaveBeenCalledOnce();
    expect(write.mock.calls).toEqual([['game', 'auto', restored, 1, saveContext]]);
  });

  it('blocks manual load while the final checkpoint is pending', async () => {
    const test = frameHarness();
    const read = vi.fn();
    const slot = { slotId: 'auto', headRevision: 1, status: 'ok' } as SaveSlot;
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        checkpointing
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{
          list: vi.fn().mockResolvedValue({ available: true, value: { slots: [slot] } }),
          read,
          write: vi.fn(),
        }}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    const load = await screen.findByRole('button', { name: 'Load' });
    expect(load).toBeDisabled();
    fireEvent.click(load);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { kind: 'JSON', status: 'needs_migration', data: { level: 2 }, autoReason: 'migration' },
    { kind: 'JSON', status: 'ok', data: { level: 2 }, autoReason: 'migration' },
    { kind: 'imported', status: 'needs_migration', data: new Uint8Array([2]), autoReason: 'checkpoint' },
  ])(
    'persists a manually migrated $kind save when the slot status is $status',
    async ({ kind, status, data, autoReason }) => {
      const test = frameHarness();
      const old = { saveSchemaVersion: 1, data };
      const migrated = { saveSchemaVersion: 2, data };
      vi.mocked(test.frame.restoreSave).mockResolvedValue(migrated);
      const write = vi.fn().mockResolvedValue(undefined);
      const onResume = vi.fn();
      const slots = [
        { slotId: 'auto', headRevision: 3, status },
        { slotId: '1', headRevision: 7, status },
      ] as SaveSlot[];
      render(
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          paused
          saveContext={saveContext}
          saves
          manualSaveSlots
          onResume={onResume}
          saveApi={{
            list: vi.fn().mockResolvedValue({ available: true, value: { slots } }),
            read: vi.fn().mockResolvedValue(old),
            write,
          }}
        />,
      );
      await openSettingsSection('Saves');
      fireEvent.click(await screen.findByRole('button', { name: /Save slot 1/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Load' }));
      await waitFor(() => expect(onResume).toHaveBeenCalledOnce());
      expect(write).toHaveBeenCalledWith('game', 'auto', { ...migrated, reason: autoReason }, 3, saveContext);
      expect(write).toHaveBeenCalledWith('game', '1', { ...migrated, reason: 'migration' }, 7, saveContext);
      if (kind === 'imported') {
        await act(async () => test.saveWrite({ ...migrated, reason: 'migration' }));
        expect(write).toHaveBeenCalledTimes(2);
      }
    },
  );

  it('discards a migration emitted while manual restore confirmation fails', async () => {
    const test = frameHarness();
    const save = { saveSchemaVersion: 2, data: { level: 2 } };
    let finish!: (value: typeof save) => void;
    vi.mocked(test.frame.restoreSave).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const write = vi.fn().mockResolvedValue(undefined);
    const toast = vi.fn();
    const slots = [{ slotId: 'auto', headRevision: 1, status: 'needs_migration' }] as SaveSlot[];
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        onResume={vi.fn()}
        toast={toast}
        saveApi={{
          localFirst: true,
          list: vi.fn().mockResolvedValue({ available: true, value: { slots } }),
          read: vi.fn().mockResolvedValue({ saveSchemaVersion: 1, data: {} }),
          confirmRead: vi.fn().mockRejectedValue(new Error('local save changed')),
          write,
        }}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(await screen.findByRole('button', { name: 'Load' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    test.saveWrite({ ...save, reason: 'migration' });
    finish(save);
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Load failed; saving is off'));
    expect(write).not.toHaveBeenCalled();
  });
});
