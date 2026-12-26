import { afterEach, expect, it, vi } from 'vitest';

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

import { PlayerSaves } from './player-saves';
import { SAVE_ELSEWHERE } from './save-lease';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.options = undefined;
  mocks.reason.mockReturnValue('checkpoint');
  mocks.loadLocalSlots.mockResolvedValue([]);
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

it('asks for no takeover when the focus only comes back from the game’s own frame', async () => {
  mocks.start.mockResolvedValue(undefined);
  showPage('visible');
  const frame = document.body.appendChild(document.createElement('iframe'));
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  try {
    await saves.start();
    expect(mocks.lease).toHaveBeenCalledOnce();
    frame.focus();
    window.dispatchEvent(new Event('blur'));
    await new Promise((resolve) => setTimeout(resolve));
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(mocks.lease).toHaveBeenCalledOnce();
    /* Away from the page and back is a return. */
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(mocks.lease).toHaveBeenCalledTimes(2));
    /* Another tab and back while the game keeps the focus: the shown page takes it over, the next click on Menu does not. */
    window.dispatchEvent(new Event('blur'));
    await new Promise((resolve) => setTimeout(resolve));
    showPage('hidden');
    showPage('visible');
    await vi.waitFor(() => expect(mocks.lease).toHaveBeenCalledTimes(3));
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(mocks.lease).toHaveBeenCalledTimes(3);
  } finally {
    saves.dispose();
    frame.remove();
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
