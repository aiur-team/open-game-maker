import { afterEach, expect, it, vi } from 'vitest';
import { packImportedSave } from '@ogm/contracts/browser';
import { Outbox } from '@gm/sdk/saves';

const mocks = vi.hoisted(() => ({
  options: undefined as
    | undefined
    | { userId: string; gameId: string; fetch: typeof globalThis.fetch; onState(slot: string, state: string): void },
  put: vi.fn(),
  loadLocal: vi.fn(),
  keepRecoveryCopy: vi.fn().mockResolvedValue(undefined),
  confirmLocal: vi.fn(),
  protectUnversioned: vi.fn(),
  loadLocalSlots: vi.fn(),
  cacheCloud: vi.fn(),
  start: vi.fn(),
  lease: vi.fn().mockResolvedValue({ expiresAt: 'later' }),
  suspend: vi.fn(),
  resume: vi.fn(),
  dispose: vi.fn(),
  close: vi.fn(),
  getOptionalSaves: vi.fn(),
  getSave: vi.fn(),
  pushToast: vi.fn(),
  reason: vi.fn(() => 'checkpoint'),
}));
vi.mock('@gm/sdk/saves', () => ({
  Outbox: { open: vi.fn(async () => ({ close: mocks.close })) },
  SaveClient: class {
    constructor(options: typeof mocks.options) {
      mocks.options = options;
    }
    put = mocks.put;
    loadLocal = mocks.loadLocal;
    keepRecoveryCopy = mocks.keepRecoveryCopy;
    confirmLocal = mocks.confirmLocal;
    protectUnversioned = mocks.protectUnversioned;
    loadLocalSlots = mocks.loadLocalSlots;
    recoveryCopies = async () => [];
    cacheCloud = mocks.cacheCloud;
    start = mocks.start;
    lease = mocks.lease;
    suspend = mocks.suspend;
    resume = mocks.resume;
    dispose = mocks.dispose;
  },
}));
vi.mock('../../features/editor/api', () => ({
  getOptionalSaves: mocks.getOptionalSaves,
  getSaveWithRevision: mocks.getSave,
  saveDeviceId: () => 'device_one',
  tabId: 'tab_one',
  saveReason: mocks.reason,
}));
vi.mock('../../lib/notify/slice', () => ({ pushToast: mocks.pushToast }));

import { assertImportedSaveCompatible, PlayerSaves, SAVE_ELSEWHERE } from './player-saves';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.options = undefined;
  mocks.reason.mockReturnValue('checkpoint');
  mocks.loadLocalSlots.mockResolvedValue([]);
});

it('queues player writes under their account and reports that they are waiting to sync', async () => {
  mocks.put.mockImplementation(async () => {
    mocks.options?.onState('auto', 'queued');
    return { state: 'queued' };
  });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: { n: 7 } }, 4, {
    branch: 'main',
    buildId: 'build_one',
  });
  expect(mocks.options).toMatchObject({ userId: 'user_one', gameId: 'game_one' });
  expect(mocks.put).toHaveBeenCalledWith('auto', expect.objectContaining({ data: { n: 7 } }), {
    ifMatch: 4,
    durableOnly: true,
    advanceOwnHead: true,
  });
  expect(mocks.pushToast).toHaveBeenCalledWith('Saved on this device; waiting to sync');
  saves.dispose();
});

it('keeps its durable client when suspending and returning to play', async () => {
  mocks.start.mockResolvedValue(undefined);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.start();
  saves.suspend();
  await vi.waitFor(() => expect(mocks.suspend).toHaveBeenCalledOnce());
  await saves.start();
  expect(Outbox.open).toHaveBeenCalledOnce();
  saves.dispose();
});

it('marks hidden-page saves for bounded keepalive handling', async () => {
  mocks.reason.mockReturnValue('hidden');
  mocks.put.mockResolvedValue({ state: 'queued' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: {} }, 1, {
    branch: 'main',
    buildId: 'build_one',
  });
  expect(mocks.put).toHaveBeenCalledWith('auto', expect.anything(), {
    ifMatch: 1,
    hidden: true,
    durableOnly: true,
    advanceOwnHead: true,
  });
  saves.dispose();
});

it('rejects a write from an obsolete build instead of assigning it to the new build', async () => {
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_new' });
  await expect(
    saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: {} }, 1, {
      branch: 'main',
      buildId: 'build_old',
    }),
  ).rejects.toThrow('context changed');
  expect(mocks.put).not.toHaveBeenCalled();
  saves.dispose();
});

it.each(['conflict', 'read_only', 'quota', 'invalid'] as const)(
  'accepts a durable final checkpoint when cloud sync is %s',
  async (state) => {
    mocks.loadLocal.mockResolvedValue(undefined);
    mocks.put.mockResolvedValue({ state });
    const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
    await expect(saves.checkpoint({ saveSchemaVersion: 1, data: { level: 9 } })).resolves.toBeUndefined();
    expect(mocks.put).toHaveBeenCalledOnce();
    saves.dispose();
  },
);

it('lists the locally queued slot when the cloud is offline', async () => {
  mocks.getOptionalSaves.mockRejectedValue(new TypeError('offline'));
  mocks.loadLocalSlots.mockResolvedValue([
    { slotId: 'auto', state: 'queued', headRevision: 3, save: { saveSchemaVersion: 1, data: { level: 4 } } },
  ]);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  expect(await saves.list('game_one', { schema: 1 })).toEqual({
    available: true,
    value: {
      slots: [
        expect.objectContaining({
          userId: 'user_one',
          gameId: 'game_one',
          slotId: 'auto',
          headRevision: 3,
          status: 'ok',
        }),
      ],
    },
  });
  saves.dispose();
});

it('shows unsynced local slots alongside cloud slots when the network is available', async () => {
  mocks.getOptionalSaves.mockResolvedValue({
    available: true,
    value: { slots: [{ slotId: '1', headRevision: 8, status: 'unsupported_old' }] },
  });
  mocks.loadLocalSlots.mockResolvedValue([
    { slotId: '1', state: 'queued', headRevision: 7, save: { saveSchemaVersion: 2, data: {} } },
    { slotId: '2', state: 'conflict', headRevision: 0, save: { saveSchemaVersion: 2, data: {} } },
  ]);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const result = await saves.list('game_one', { schema: 2 });
  expect(result).toMatchObject({
    available: true,
    value: {
      slots: [
        { slotId: '1', headRevision: 8, status: 'ok' },
        { slotId: '2', headRevision: 0, status: 'ok' },
      ],
    },
  });
  saves.dispose();
});

it('falls back to local slots when the cloud list never responds', async () => {
  vi.useFakeTimers();
  try {
    mocks.getOptionalSaves.mockImplementation(() => new Promise(() => undefined));
    mocks.loadLocalSlots.mockResolvedValue([
      { slotId: 'auto', state: 'cached', headRevision: 3, save: { saveSchemaVersion: 2, data: {} } },
    ]);
    const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
    const result = saves.list('game_one', { schema: 1, migratesFrom: 2 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject({ available: true, value: { slots: [{ status: 'needs_migration' }] } });
    saves.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it('caches a cloud save with the revision of its response, not an older slot list', async () => {
  mocks.getOptionalSaves.mockResolvedValue({
    available: true,
    value: { slots: [{ slotId: 'auto', headRevision: 1 }] },
  });
  mocks.loadLocal.mockResolvedValue(undefined);
  mocks.getSave.mockResolvedValue({ save: { saveSchemaVersion: 1, data: { level: 5 } }, revision: 5 });
  mocks.cacheCloud.mockResolvedValue(undefined);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.cloudList();
  expect(await saves.read('game_one', 'auto')).toEqual({ saveSchemaVersion: 1, data: { level: 5 } });
  expect(mocks.cacheCloud).not.toHaveBeenCalled();
  await saves.confirmRead('auto');
  expect(mocks.cacheCloud).toHaveBeenCalledWith('auto', { saveSchemaVersion: 1, data: { level: 5 } }, 5);
  saves.dispose();
});

it('refuses to adopt a local snapshot that changed while the game restored it', async () => {
  mocks.loadLocal.mockResolvedValueOnce({
    state: 'queued',
    headRevision: 1,
    save: { saveSchemaVersion: 1, data: { n: 1 } },
  });
  mocks.confirmLocal.mockRejectedValueOnce(new Error('local save changed during restore'));
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.local('auto');
  await expect(saves.confirmRead('auto')).rejects.toThrow('local save changed');
  saves.dispose();
});

it('confirms a cached local revision after an offline manual load', async () => {
  const save = { saveSchemaVersion: 1, data: { level: 4 } };
  mocks.loadLocal.mockResolvedValue({ state: 'cached', headRevision: 3, save });
  mocks.getSave.mockRejectedValueOnce(new TypeError('offline'));
  mocks.confirmLocal.mockResolvedValueOnce(undefined);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  expect(await saves.read('game_one', 'auto')).toEqual(save);
  await saves.confirmRead('auto');
  expect(mocks.confirmLocal).toHaveBeenCalledWith('auto', save);
  expect(mocks.protectUnversioned).not.toHaveBeenCalled();
  saves.dispose();
});

it('falls back to the cached save when the cloud response stalls', async () => {
  vi.useFakeTimers();
  try {
    const save = { saveSchemaVersion: 1, data: { level: 4 } };
    mocks.loadLocal.mockResolvedValue({ state: 'cached', headRevision: 3, save });
    mocks.getSave.mockImplementationOnce(() => new Promise(() => undefined));
    mocks.confirmLocal.mockResolvedValueOnce(undefined);
    const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
    const result = saves.read('game_one', 'auto');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toEqual(save);
    await saves.confirmRead('auto');
    expect(mocks.confirmLocal).toHaveBeenCalledWith('auto', save);
    saves.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it('loads an imported save whose response takes longer than the JSON deadline', async () => {
  const importedSave = {
    upstream: 'u1',
    engine: 'e1',
    game: 'g1',
    mods: [],
    shim: 's1',
    format: 'f1',
    namespace: 'main',
  };
  const data = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility: importedSave,
    files: [{ path: 'world', bytes: new Uint8Array([1]) }],
  });
  const save = { saveSchemaVersion: 1, data };
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  saves.forManifest({ saveSchema: 1, importedSave });
  vi.useFakeTimers();
  try {
    mocks.loadLocal.mockResolvedValueOnce(undefined);
    mocks.getSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ save, revision: 4 }), 8_000);
        }),
    );
    await Promise.all([
      expect(saves.read('game_one', 'auto')).resolves.toEqual(save),
      vi.advanceTimersByTimeAsync(8_000),
    ]);
  } finally {
    saves.dispose();
    vi.useRealTimers();
  }
});

it('binds a replay lease to the queued account and device', async () => {
  mocks.start.mockResolvedValue(undefined);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ expiresAt: 'later' }))
    .mockResolvedValueOnce(Response.json({ revision: 1 }));
  vi.stubGlobal('fetch', fetch);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.start();
  expect(mocks.lease).toHaveBeenCalledWith(true);
  await mocks.options!.fetch('/api/v1/saves/game_one/auto', {
    method: 'PUT',
    headers: { 'idempotency-key': 'device_old:5', 'x-save-user': 'user_one' },
  });
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({
    headers: expect.objectContaining({ 'x-save-user': 'user_one' }),
    body: JSON.stringify({ deviceId: 'device_old', tabId: 'tab_one' }),
  });
  saves.dispose();
});

it('refuses imported saves from another namespace before hydration', async () => {
  const compatibility = {
    upstream: 'u1',
    engine: 'e1',
    game: 'g1',
    mods: [],
    shim: 's1',
    format: 'f1',
    namespace: 'main',
  };
  const data = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility,
    files: [{ path: 'world', bytes: new Uint8Array([1]) }],
  });
  const manifest = { importedSave: { ...compatibility, namespace: 'experiment' } };
  await expect(assertImportedSaveCompatible({ saveSchemaVersion: 1, data }, manifest)).rejects.toThrow('incompatible');
  await expect(
    assertImportedSaveCompatible({ saveSchemaVersion: 1, data }, { importedSave: compatibility }),
  ).resolves.toBeUndefined();
  const migration = {
    importedSave: { ...compatibility, format: 'f2' },
    migratesFrom: 1,
    importedSaveMigratesFrom: [compatibility],
  };
  await expect(assertImportedSaveCompatible({ saveSchemaVersion: 1, data }, migration)).resolves.toBeUndefined();
  await expect(assertImportedSaveCompatible({ saveSchemaVersion: 1, data }, migration, false)).rejects.toThrow(
    'incompatible',
  );
});

it('rejects JSON from an imported recovery row unless the build declares that legacy schema', async () => {
  const compatibility = {
    upstream: 'u1',
    engine: 'e1',
    game: 'g1',
    mods: [],
    shim: 's1',
    format: 'f1',
    namespace: 'main',
  };
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const legacy = { saveSchemaVersion: 1, data: { level: 4 } };
  mocks.getOptionalSaves.mockResolvedValue({
    available: true,
    value: { slots: [{ slotId: 'auto', headRevision: 1, status: 'ok' }] },
  });
  mocks.getSave.mockResolvedValue({ save: legacy, revision: 1 });
  const current = saves.forManifest({ importedSave: compatibility, saveSchema: 1 });
  await expect(current.recovery?.read({ kind: 'cloud', revision: 1 })).rejects.toThrow('save incompatible');
  current.forManifest({ importedSave: compatibility, saveSchema: 2, migratesFrom: 1 });
  await expect(current.recovery?.read({ kind: 'cloud', revision: 1 })).resolves.toEqual(legacy);
  expect(mocks.getOptionalSaves).toHaveBeenLastCalledWith(
    'game_one',
    { schema: 2, migratesFrom: 1 },
    'user_one',
    expect.any(AbortSignal),
    'main',
  );
  saves.dispose();
});

it('uses order metadata to seal a local recovery checkpoint without storing it in the copy', async () => {
  const compatibility = {
    upstream: 'u1',
    engine: 'love-11.5',
    game: 'g1',
    mods: [],
    shim: 's1',
    format: 'f1',
    namespace: 'main',
  };
  const data = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility,
    files: [{ path: 'world', bytes: Uint8Array.of(1) }],
  });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const recovery = saves.forManifest({ importedSave: compatibility, saveSchema: 1 }).recovery!;
  const payload = { saveSchemaVersion: 1, data };
  mocks.loadLocal.mockResolvedValueOnce({ save: payload }).mockResolvedValueOnce(undefined);
  await recovery.confirmLocal(await recovery.read({ kind: 'local', key: 'prior_copy' }), 'prior_copy');

  const ordered = { ...payload, _ogmOrder: { stream: 'frame-a', sequence: 1 } };
  const late = { ...payload, _ogmOrder: { stream: 'frame-a', sequence: 2 } };
  await saves.checkpoint(ordered, { closing: true });
  const [slot, stored] = mocks.keepRecoveryCopy.mock.lastCall!;
  expect(slot).toBe('auto');
  expect(stored).not.toHaveProperty('_ogmOrder');
  expect(Array.from((stored as typeof payload).data)).toEqual(Array.from(data));
  expect(saves.isSuperseded(late)).toBe(true);
  expect(mocks.put).not.toHaveBeenCalled();
  saves.dispose();
});

it('forwards the explicitly selected migration source instead of the current slot head', async () => {
  mocks.reason.mockReturnValue('migration');
  mocks.put.mockResolvedValue({ state: 'saved_local' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    await saves.write('game_one', 'auto', { saveSchemaVersion: 2, data: {} }, 5, {
      branch: 'main',
      buildId: 'build_one',
      migratedFromRevision: 1,
    });
    expect(mocks.put).toHaveBeenCalledWith(
      'auto',
      expect.anything(),
      expect.objectContaining({ ifMatch: 5, migratedFromRevision: 1 }),
    );
  } finally {
    saves.dispose();
  }
});

it('lets a migration without an explicit source follow its queued predecessor', async () => {
  mocks.reason.mockReturnValue('migration');
  mocks.put.mockResolvedValue({ state: 'saved_local' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    await saves.write('game_one', 'auto', { saveSchemaVersion: 2, data: {} }, 5, {
      branch: 'main',
      buildId: 'build_one',
    });
    expect(mocks.put.mock.calls[0]?.[2]).not.toHaveProperty('migratedFromRevision');
  } finally {
    saves.dispose();
  }
});

it('keeps the running release id on queued saves', async () => {
  mocks.put.mockResolvedValue({ state: 'saved_local' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    saves.setReleaseId('release_running');
    await saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: {} }, 5, {
      branch: 'main',
      buildId: 'build_one',
    });
    expect(mocks.put).toHaveBeenCalledWith(
      'auto',
      expect.anything(),
      expect.objectContaining({ releaseId: 'release_running' }),
    );
  } finally {
    saves.dispose();
  }
});

it('loads a historical cloud revision without adopting a newer local snapshot', async () => {
  const local = { saveSchemaVersion: 1, data: { version: 'local' } };
  const older = { saveSchemaVersion: 1, data: { version: 'historical' } };
  mocks.getOptionalSaves.mockResolvedValue({
    available: true,
    value: { slots: [{ slotId: 'auto', headRevision: 5 }] },
  });
  mocks.loadLocal.mockResolvedValue({ state: 'queued', headRevision: 5, save: local });
  mocks.getSave.mockResolvedValue({ save: older, revision: 1 });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    await saves.cloudList();
    await expect(saves.read('game_one', 'auto', 1)).resolves.toEqual(older);
    await saves.confirmRead('auto');
    expect(mocks.getSave).toHaveBeenCalledWith(
      'game_one',
      'auto',
      'user_one',
      'main',
      expect.any(AbortSignal),
      1,
      undefined,
    );
    expect(mocks.loadLocal).not.toHaveBeenCalled();
    expect(mocks.cacheCloud).not.toHaveBeenCalled();
    expect(mocks.confirmLocal).not.toHaveBeenCalled();
  } finally {
    saves.dispose();
  }
});

/* One account, two devices (Kevin 12-23: a desktop left open made every save on his phone say "Save failed"). */
function showPage(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

it('takes the save lease over on the device the player opens or comes back to', async () => {
  mocks.start.mockResolvedValue(undefined);
  showPage('visible');
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    await saves.start();
    expect(mocks.lease).toHaveBeenCalledExactlyOnceWith(true);
    showPage('hidden');
    expect(mocks.lease).toHaveBeenCalledOnce();
    showPage('visible');
    await vi.waitFor(() => expect(mocks.lease).toHaveBeenCalledTimes(2));
    expect(mocks.lease).toHaveBeenLastCalledWith(true);
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(mocks.lease).toHaveBeenCalledTimes(3));
    saves.dispose();
    showPage('visible');
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    expect(mocks.lease).toHaveBeenCalledTimes(3);
  } finally {
    saves.dispose();
    showPage('visible');
  }
});

it('does not take the lease from the device in use when it opens in a hidden tab', async () => {
  mocks.start.mockResolvedValue(undefined);
  showPage('hidden');
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    await saves.start();
    expect(mocks.lease).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    saves.dispose();
    showPage('visible');
  }
});

it('keeps a save made while another device holds the lease without calling it a failure', async () => {
  mocks.loadLocal.mockResolvedValue(undefined);
  mocks.put.mockResolvedValue({ state: 'read_only', heldBy: null });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await expect(
    saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: { level: 3 } }, 0, {
      branch: 'main',
      buildId: 'build_one',
    }),
  ).resolves.toEqual({ state: 'read_only', heldBy: null });
  saves.dispose();
});

it('says once, calmly, that saves stay on this device while another device plays', async () => {
  const fetch = vi.fn().mockImplementation(async () => Response.json({ heldBy: 'device_two' }, { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  mocks.start.mockResolvedValue(undefined);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  await saves.start();
  for (const seq of [1, 2, 3]) {
    const response = await mocks.options!.fetch('/api/v1/games/game_one/saves/auto', {
      method: 'PUT',
      headers: { 'idempotency-key': `device_one:${seq}`, 'x-save-user': 'user_one' },
    });
    expect(response.status).toBe(423);
  }
  // Only the lease was asked; no save was sent over another device's lease.
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(mocks.pushToast).toHaveBeenCalledExactlyOnceWith(SAVE_ELSEWHERE);
  saves.dispose();
});
