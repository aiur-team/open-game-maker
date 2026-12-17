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
    fireEvent.click(await screen.findByRole('button', { name: 'Load Auto save' }));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Load Auto save' }));
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    act(() => test.saveWrite({ saveSchemaVersion: 1, data: { room: 4 }, reason: 'hidden' }));
    await act(async () => finishRead(restored));
    expect(onResume).toHaveBeenCalledOnce();
    expect(write.mock.calls).toEqual([['game', 'auto', restored, 1, saveContext]]);
  });
});

describe('PlatformHud manual saves', () => {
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
    const load = await screen.findByRole('button', { name: 'Load Auto save' });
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
      const write = vi.fn();
      const writeForFrame = vi.fn().mockResolvedValue(undefined);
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
            writeForFrame,
          }}
        />,
      );
      await openSettingsSection('Saves');
      fireEvent.click(await screen.findByRole('button', { name: 'Load Slot 1' }));
      await waitFor(() => expect(onResume).toHaveBeenCalledOnce());
      expect(write).not.toHaveBeenCalled();
      expect(writeForFrame).toHaveBeenCalledWith(
        test.frame,
        undefined,
        'game',
        'auto',
        { ...migrated, reason: autoReason },
        3,
        saveContext,
      );
      expect(writeForFrame).toHaveBeenCalledWith(
        test.frame,
        undefined,
        'game',
        '1',
        { ...migrated, reason: 'migration' },
        7,
        {
          ...saveContext,
          migratedFromRevision: 7,
        },
      );
      if (kind === 'imported') {
        await act(async () => test.saveWrite({ ...migrated, reason: 'migration' }));
        expect(writeForFrame).toHaveBeenCalledTimes(2);
      }
    },
  );
});

describe('PlatformHud manual saves', () => {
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
    fireEvent.click(await screen.findByRole('button', { name: 'Load Auto save' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    test.saveWrite({ ...save, reason: 'migration' });
    finish(save);
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Game restored, but Auto save could not be confirmed'));
    expect(write).not.toHaveBeenCalled();
  });
});

describe('PlatformHud checkpoint and pause', () => {
  it('persists checkpoints while the cloud slot list is still stalled', async () => {
    const test = frameHarness();
    const write = vi.fn().mockResolvedValue(undefined);
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves
        onResume={vi.fn()}
        saveApi={{ localFirst: true, list: () => new Promise(() => undefined), read: vi.fn(), write }}
      />,
    );
    await waitFor(() => expect(test.frame.onSaveWrite).toHaveBeenCalledOnce());
    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 9 } });
    await waitFor(() => expect(write).toHaveBeenCalledWith('game', 'auto', expect.anything(), undefined, saveContext));
  });

  it('keeps the game paused when its HUD remounts on the same controller', async () => {
    const { frame } = frameHarness();
    const hud = (key: string, paused: boolean) => (
      <PlatformHud
        key={key}
        build="draft"
        frame={frame}
        gameId="game"
        paused={paused}
        saveContext={saveContext}
        saves={false}
        onResume={vi.fn()}
      />
    );
    const view = render(hud('original', true));
    view.rerender(hud('remounted', true));
    await Promise.resolve();

    expect(frame.pause).toHaveBeenCalled();
    expect(frame.resume).not.toHaveBeenCalled();

    view.rerender(hud('remounted', false));
    await waitFor(() => expect(frame.resume).toHaveBeenCalledOnce());
  });
});
