import { expect, it, vi } from 'vitest';
import type { GameInstance } from '@ogm/contracts/game';

import { restoreGameSave } from './restore-game-save.js';

/* OGM #4302: a game whose restore() throws refused the save; the host must hear that, not "unsupported". */

it('answers save_restore_failed when the game throws while restoring, as an async restore does', () => {
  const send = vi.fn();
  const machine = { restoreFailed: vi.fn(), restored: vi.fn() };
  const instance = {
    serialize: () => ({ saveSchemaVersion: 1, data: {} }),
    restore: () => {
      throw new TypeError("Cannot read properties of null (reading 'physics')");
    },
  } as unknown as GameInstance<unknown, unknown>;
  restoreGameSave({
    envelope: { v: 1, id: 'r1', t: 'save.restore', payload: { saveSchemaVersion: 1, data: null } },
    instance,
    arenaActive: false,
    machine: machine as never,
    nativeWorkPending: false,
    serializeNative: (work) => Promise.resolve(work()),
    send,
    saveForHost: (save) => save,
    finished: vi.fn(),
  });
  expect(send).toHaveBeenCalledExactlyOnceWith('error', expect.objectContaining({ code: 'save_restore_failed' }), 'r1');
  expect(machine.restoreFailed).toHaveBeenCalledOnce();
  expect(machine.restored).not.toHaveBeenCalled();
});
