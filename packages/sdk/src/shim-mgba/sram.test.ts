import { describe, expect, it, vi } from 'vitest';
import { createSramStore, type SramFile } from './sram.js';

function file(bytes: Uint8Array | null = null) {
  return { write: vi.fn<SramFile['write']>(), flush: () => bytes, reload: vi.fn<SramFile['reload']>() };
}

describe('SRAM store', () => {
  it('writes a startup restore before the game starts, without restarting it', () => {
    const store = createSramStore();
    const save = new Uint8Array(32 * 1024).map((_, index) => index % 251);
    const encoded = btoa(String.fromCharCode(...save));
    store.restore(encoded);
    const core = file(save);
    store.attach(core);
    // Compare bytes directly: the deep matcher on a 32 KiB array times out on a loaded host.
    expect(core.write).toHaveBeenCalledOnce();
    expect(Buffer.compare(core.write.mock.calls[0]![0], save)).toBe(0);
    store.started();
    expect(core.reload).not.toHaveBeenCalled();
    // The restored bytes round-trip unchanged, so the ROM's first save is not lost to a stale copy.
    expect(store.data()).toBe(encoded);
    expect(store.refresh()).toBe(false);
  });

  it('reloads the running game when a save is loaded mid-run', () => {
    const store = createSramStore();
    const core = file(new Uint8Array([1]));
    store.attach(core);
    store.started();
    store.restore(btoa('\x07'));
    expect(core.write).toHaveBeenCalledExactlyOnceWith(new Uint8Array([7]));
    expect(core.reload).toHaveBeenCalledOnce();
  });

  it('does not restart when rolling back to the same save', () => {
    const store = createSramStore();
    const core = file(new Uint8Array([7]));
    store.attach(core);
    store.started();
    store.restore(btoa('\x07'));
    core.write.mockClear();
    core.reload.mockClear();
    store.restore(btoa('\x07'));
    expect(core.write).not.toHaveBeenCalled();
    expect(core.reload).not.toHaveBeenCalled();
  });

  it('keeps a restored save when the game has not created its save file yet', () => {
    const store = createSramStore();
    store.restore(btoa('\x05'));
    store.attach(file(null));
    store.started();
    expect(store.data()).toBe(btoa('\x05'));
  });

  it('ignores an empty restore', () => {
    const store = createSramStore();
    const core = file(null);
    store.attach(core);
    store.restore(null);
    expect(core.write).not.toHaveBeenCalled();
    expect(store.data()).toBeNull();
  });

  it('reads nothing before the game starts', () => {
    const store = createSramStore();
    const flush = vi.fn(() => new Uint8Array([1]));
    store.attach({ write: vi.fn(), flush, reload: vi.fn() });
    expect(store.refresh()).toBe(false);
    expect(flush).not.toHaveBeenCalled();
  });

  it('keeps a save observed by an editor snapshot pending for the next checkpoint', () => {
    const store = createSramStore();
    store.attach(file(new Uint8Array([7])));
    store.started();

    expect(store.snapshot()).toEqual(new Uint8Array([7]));
    expect(store.refresh()).toBe(true);
    expect(store.refresh()).toBe(false);
  });

  it('retains a rollback observation until a checkpoint and consumes a sent save', async () => {
    const store = createSramStore();
    const flush = vi.fn(() => new Uint8Array([7]));
    store.attach({ ...file(), flush });
    store.started();

    expect(store.data()).toBe(btoa('\x07'));
    await Promise.resolve();
    expect(store.refresh()).toBe(true);
    expect(store.refresh()).toBe(false);

    flush.mockReturnValue(new Uint8Array([8]));
    const written = store.data();
    expect(written).toBe(btoa('\x08'));
    store.acknowledgeObservation(written);
    expect(store.refresh()).toBe(false);
  });

  it('keeps a newer SRAM observation when an older save is acknowledged', () => {
    const store = createSramStore();
    const flush = vi.fn(() => new Uint8Array([7]));
    store.attach({ ...file(), flush });
    store.started();
    const written = store.data();

    flush.mockReturnValue(new Uint8Array([8]));
    expect(store.snapshot()).toEqual(new Uint8Array([8]));
    store.acknowledgeObservation(written);
    expect(store.refresh()).toBe(true);
    expect(store.refresh()).toBe(false);
  });
});

describe('SRAM before the ROM saves', () => {
  it('treats an unwritten battery buffer as no save, so it never replaces a real one', () => {
    const store = createSramStore();
    store.restore(btoa('\x05'));
    store.attach(file(new Uint8Array(128 * 1024).fill(0xff)));
    store.started();
    expect(store.refresh()).toBe(false);
    expect(store.data()).toBe(btoa('\x05'));
  });
});
