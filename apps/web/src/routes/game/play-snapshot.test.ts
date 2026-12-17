import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ createPlaySnapshot: vi.fn(), getPlaySnapshot: vi.fn() }));
const notify = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('../../features/editor/api', () => api);
vi.mock('../../lib/notify/slice', () => notify);

import {
  captureSnapshot,
  deliverSnapshotLink,
  markSnapshotOpen,
  snapshotName,
  snapshotRestoreOptions,
} from './play-snapshot';

afterEach(() => {
  vi.clearAllMocks();
  delete window.__ogmSnapshot;
});

describe('play snapshots', () => {
  it('stores what the game serialized now and returns the link that reopens it on its build', async () => {
    const save = { saveSchemaVersion: 2, data: { room: 4 } };
    api.createPlaySnapshot.mockResolvedValue({ id: 'snap_1', gameId: 'g 1', buildId: 'build_1' });
    await expect(
      captureSnapshot({
        gameId: 'g 1',
        buildId: 'build_1',
        name: '  Boss door  ',
        capture: async () => save,
        origin: 'https://app.example',
      }),
    ).resolves.toBe('https://app.example/g/g%201?build=build_1&snapshot=snap_1');
    expect(api.createPlaySnapshot).toHaveBeenCalledWith('g 1', { buildId: 'build_1', name: 'Boss door', save });
  });

  it('stores nothing when the game cannot serialize', async () => {
    await expect(
      captureSnapshot({
        gameId: 'g',
        buildId: 'b',
        name: 'x',
        capture: () => Promise.reject(new Error('timeout')),
      }),
    ).rejects.toThrow('timeout');
    expect(api.createPlaySnapshot).not.toHaveBeenCalled();
  });

  it('does not send binary imported saves through the JSON snapshot-link endpoint', async () => {
    await expect(
      captureSnapshot({
        gameId: 'g',
        buildId: 'b',
        name: 'x',
        capture: async () => ({ saveSchemaVersion: 1, data: new Uint8Array([1, 2]) }),
      }),
    ).rejects.toThrow('binary snapshot links');
    expect(api.createPlaySnapshot).not.toHaveBeenCalled();
  });

  it("restores the snapshot's payload at startup and reports a build that cannot open it", async () => {
    const save = { saveSchemaVersion: 1, data: {} };
    api.getPlaySnapshot.mockResolvedValue({ id: 'snap_1', buildId: 'build_1', save });
    const options = snapshotRestoreOptions('g', 'snap_1', 'build_1');
    await expect(options.startupRestore()).resolves.toBe(save);
    expect(api.getPlaySnapshot).toHaveBeenCalledWith('g', 'snap_1');
    expect(options.failStartupOnRestoreError).toBe(true);
    options.onStartupRestoreError();
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_1', state: 'failed' });
    markSnapshotOpen('snap_1', 'restored');
    expect(window.__ogmSnapshot).toEqual({ id: 'snap_1', state: 'failed' });
    expect(notify.pushToast).toHaveBeenCalledWith('This snapshot cannot open on this version');
  });

  it('rejects a snapshot recorded for a different build instead of reporting it restored', async () => {
    api.getPlaySnapshot.mockResolvedValue({
      id: 'snap_1',
      buildId: 'old_build',
      save: { saveSchemaVersion: 1, data: { room: 4 } },
    });
    const loaded = vi.fn();
    const options = snapshotRestoreOptions('g', 'snap_1', 'new_build', loaded);
    await expect(options.startupRestore()).rejects.toThrow();
    expect(loaded).not.toHaveBeenCalled();
  });

  it('names a moment after its game, within the 80 character limit', () => {
    expect(snapshotName('Goblin Cellar', new Date(2026, 11, 10, 9, 30))).toMatch(/^Goblin Cellar · .+/u);
    expect(snapshotName('x'.repeat(120)).length).toBe(80);
  });

  it('falls back to the clipboard when the share sheet is refused after the save await', async () => {
    const writeText = vi.fn(async () => undefined);
    const share = vi.fn(() => Promise.reject(new DOMException('no gesture', 'NotAllowedError')));
    await deliverSnapshotLink('https://app.example/g/g?snapshot=snap_1', { share, clipboard: { writeText } });
    expect(writeText).toHaveBeenCalledWith('https://app.example/g/g?snapshot=snap_1');
    expect(notify.pushToast).toHaveBeenCalledWith('Link copied');
  });

  it('stays quiet when the player cancels the share sheet', async () => {
    const writeText = vi.fn(async () => undefined);
    const share = vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    await deliverSnapshotLink('https://app.example/g/g?snapshot=snap_1', { share, clipboard: { writeText } });
    expect(writeText).not.toHaveBeenCalled();
    expect(notify.pushToast).not.toHaveBeenCalled();
  });
});
