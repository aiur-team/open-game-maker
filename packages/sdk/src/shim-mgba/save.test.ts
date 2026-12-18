import { expect, it, vi } from 'vitest';

import { createMgbaSavePort, MGBA_MAX_SRAM_BYTES } from './save.js';
import { createSramStore } from './sram.js';

it('preserves version-1 SRAM and rejects malformed or oversized restores before changing the running game', () => {
  const sram = createSramStore();
  const write = vi.fn();
  const reload = vi.fn();
  sram.attach({ write, reload, flush: () => null });
  const save = createMgbaSavePort(sram);
  expect(save.empty()).toEqual({ saveSchemaVersion: 1, data: null });
  expect(save.canCapture()).toBe(false);
  save.restore({ saveSchemaVersion: 1, data: 'AQIDBA==' });
  expect(write).toHaveBeenCalledOnce();
  sram.started();
  save.started();
  expect(save.capture()).toEqual({ saveSchemaVersion: 1, data: 'AQIDBA==' });
  expect(save.canCapture()).toBe(true);
  expect(() => save.restore({ saveSchemaVersion: 2, data: 'BQ==' })).toThrow();
  expect(() => save.restore({ saveSchemaVersion: 1, data: 'not base64!' })).toThrow();
  expect(() => save.restore({ saveSchemaVersion: 1, data: 'A'.repeat(MGBA_MAX_SRAM_BYTES * 2) })).toThrow();
  expect(write).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  expect(save.capture().data).toBe('AQIDBA==');
  save.restore({ saveSchemaVersion: 1, data: 'BQY=' });
  expect(write).toHaveBeenCalledTimes(2);
  expect(reload).toHaveBeenCalledOnce();
  save.dispose();
  expect(save.canCapture()).toBe(false);
});

it.each(['write', 'reload'] as const)('rolls a failed native %s restore back to the previous SRAM', (failure) => {
  let file = Uint8Array.of(1, 2, 3);
  let fail = false;
  const sram = createSramStore();
  sram.attach({
    flush: () => file.slice(),
    write(bytes) {
      if (fail && failure === 'write') {
        fail = false;
        throw new Error('write failed');
      }
      file = bytes.slice();
    },
    reload() {
      if (fail && failure === 'reload') {
        fail = false;
        throw new Error('reload failed');
      }
    },
  });
  sram.started();
  const save = createMgbaSavePort(sram);
  save.started();
  expect(save.capture().data).toBe('AQID');
  fail = true;
  expect(() => save.restore({ saveSchemaVersion: 1, data: 'BAUG' })).toThrow(`${failure} failed`);
  expect([...file]).toEqual([1, 2, 3]);
  expect(save.capture().data).toBe('AQID');
  expect(save.canCapture()).toBe(true);
});

it('blocks future captures when a failed restore cannot be rolled back', () => {
  const sram = createSramStore();
  let fail = false;
  sram.attach({
    write: () => {
      if (fail) throw new Error('write failed');
    },
    flush: () => Uint8Array.of(1, 2, 3),
    reload() {},
  });
  sram.restore('AQID');
  sram.started();
  const save = createMgbaSavePort(sram);
  save.started();
  fail = true;
  expect(() => save.restore({ saveSchemaVersion: 1, data: 'BAUG' })).toThrow(/roll back/i);
  expect(save.canCapture()).toBe(false);
  expect(save.isSafe?.()).toBe(false);
  expect(() => save.capture()).toThrow(/unavailable/i);
});
