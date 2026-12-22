import type { GameInstance, SaveData } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSaveMachine, type SaveWrite } from './machine.js';

type State = { value: number };

function fixture(captureThumbnail?: () => string | undefined, onSaveWritten?: (save: SaveData<State>) => void) {
  let value = 0;
  let safe = true;
  const instance = {
    serialize: vi.fn((): SaveData<State> => ({ saveSchemaVersion: 1, data: { value } })),
    canSaveNow: vi.fn(() => safe),
  } as unknown as GameInstance<unknown, State>;
  const send = vi.fn();
  const states: string[] = [];
  const machine = createSaveMachine({
    instance,
    send,
    captureThumbnail,
    onSaveWritten,
    onState: (state) => states.push(state),
  });
  return {
    instance,
    machine,
    send,
    states,
    setValue: (next: number) => (value = next),
    setSafe: (next: boolean) => (safe = next),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('save machine', () => {
  it('withholds the suspend acknowledgement if sending the save throws', () => {
    const { machine, send } = fixture();
    const acknowledge = vi.fn();
    send.mockImplementationOnce(() => {
      throw new Error('write failed');
    });

    expect(() => machine.suspend(acknowledge)).toThrow('write failed');
    expect(acknowledge).not.toHaveBeenCalled();
    machine.suspend(acknowledge);
    expect(acknowledge).toHaveBeenCalledOnce();
    machine.dispose();
  });

  it.each([true, false])('acknowledges a queued native suspend only if its write is posted (%s)', async (posted) => {
    let completeCheckpoint!: (save: SaveData<State>) => void;
    const checkpoint = new Promise<SaveData<State>>((resolve) => (completeCheckpoint = resolve));
    let completeTransfer!: (posted: boolean) => void;
    const transfer = new Promise<boolean>((resolve) => (completeTransfer = resolve));
    const suspendSave = { saveSchemaVersion: 1, data: { value: 9 }, thumbnail: 'data:image/webp;base64,YWJj' };
    const send = vi.fn<(type: 'save.write', payload: SaveWrite<State>) => void | Promise<boolean>>();
    send.mockReturnValueOnce(undefined).mockReturnValueOnce(transfer);
    const acknowledge = vi.fn();
    const machine = createSaveMachine({
      instance: {
        serialize: () => ({ saveSchemaVersion: 1, data: { value: 0 } }),
        serializeAsync: vi.fn().mockReturnValueOnce(checkpoint).mockResolvedValueOnce(suspendSave),
      },
      send,
    });
    try {
      machine.markDirty();
      machine.checkpoint();
      machine.suspend(acknowledge);
      expect(send).not.toHaveBeenCalled();
      expect(acknowledge).not.toHaveBeenCalled();

      completeCheckpoint({ saveSchemaVersion: 1, data: { value: 8 } });
      await vi.waitFor(() =>
        expect(send).toHaveBeenLastCalledWith('save.write', {
          saveSchemaVersion: 1,
          data: { value: 9 },
          reason: 'hidden',
        }),
      );
      expect(send).toHaveBeenCalledTimes(2);
      expect(acknowledge).not.toHaveBeenCalled();

      completeTransfer(posted);
      await transfer;
      expect(acknowledge).toHaveBeenCalledTimes(posted ? 1 : 0);
    } finally {
      machine.dispose();
    }
  });

  it('reuses the last safe snapshot when the game cannot save now', () => {
    const { machine, send, setSafe, setValue } = fixture();
    setValue(9);
    setSafe(false);
    machine.markDirty();
    machine.hidden();

    expect(send).toHaveBeenCalledWith('save.write', expect.objectContaining({ data: { value: 0 }, reason: 'hidden' }));
    machine.dispose();
  });
});

describe('save machine', () => {
  it('acknowledges only a freshly serialized save that was sent', () => {
    const { instance, machine: original, setSafe, setValue } = fixture();
    original.dispose();
    const send = vi.fn();
    const onSaveWritten = vi.fn();
    const machine = createSaveMachine({ instance, send, onSaveWritten });
    try {
      setValue(9);
      instance.serialize(); // An editor's rollback snapshot has no save transport.
      machine.pause();
      expect(send).not.toHaveBeenCalled();
      expect(onSaveWritten).not.toHaveBeenCalled();

      setSafe(false);
      machine.markDirty();
      machine.pause();
      expect(send).toHaveBeenCalledExactlyOnceWith('save.write', expect.objectContaining({ data: { value: 0 } }));
      expect(onSaveWritten).not.toHaveBeenCalled();

      setSafe(true);
      machine.markDirty();
      machine.pause();
      expect(onSaveWritten).toHaveBeenCalledExactlyOnceWith({ saveSchemaVersion: 1, data: { value: 9 } });
      expect(onSaveWritten.mock.invocationCallOrder[0]).toBeGreaterThan(send.mock.invocationCallOrder[1]!);
    } finally {
      machine.dispose();
    }
  });

  it('uses the restored state as the last safe snapshot', () => {
    const { machine, send, setSafe } = fixture();
    machine.restored({ saveSchemaVersion: 1, data: { value: 42 } });
    setSafe(false);
    machine.markDirty();
    machine.hidden();
    expect(send).toHaveBeenCalledWith('save.write', expect.objectContaining({ data: { value: 42 } }));
    machine.dispose();
  });

  it('holds checkpoints until all queued restores have finished', () => {
    const { machine, send, setSafe } = fixture();
    try {
      machine.restoring();
      machine.restoring();
      machine.restored({ saveSchemaVersion: 1, data: { value: 42 } });
      machine.markDirty();
      setSafe(false);
      machine.hidden();
      expect(send).not.toHaveBeenCalled();

      machine.restoreFailed();
      machine.hidden();
      expect(send).toHaveBeenCalledExactlyOnceWith('save.write', {
        saveSchemaVersion: 1,
        data: { value: 42 },
        reason: 'hidden',
      });
    } finally {
      machine.dispose();
    }
  });

  it('retains the screenshot of the last safe state when saving becomes unsafe', () => {
    let safe = true;
    const instance = {
      serialize: () => ({ saveSchemaVersion: 1, data: {} }),
      canSaveNow: () => safe,
    };
    const send = vi.fn();
    const captureThumbnail = vi.fn().mockReturnValue('data:image/webp;base64,YWJj');
    const machine = createSaveMachine({ instance, send, captureThumbnail });
    machine.markDirty();
    machine.checkpoint();
    safe = false;
    machine.markDirty();
    machine.hidden();
    expect(captureThumbnail).toHaveBeenCalledOnce();
    expect(send).toHaveBeenLastCalledWith(
      'save.write',
      expect.objectContaining({ thumbnail: 'data:image/webp;base64,YWJj' }),
    );
    machine.dispose();
  });
});
