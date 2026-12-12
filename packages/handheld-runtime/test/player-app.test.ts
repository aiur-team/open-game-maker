import { createHash } from 'node:crypto';

import { nobleSigner, signRecord } from '@gm/device-sync/device';
import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/host-buttons';
import type { SaveRecord } from '@ogm/contracts/scores';
import { describe, expect, it, vi } from 'vitest';

import { createPlayer, type PlayerOptions } from '../js/player/app.js';
import { createPlayerInput } from '../js/player/input.js';
import { readLibrary } from '../js/player/library.js';
import type { PlayerView } from '../js/player/render.js';
import { openSettings } from '../js/player/settings.js';
import type { OgmFs, UpdateState } from '../js/player/update.js';

const root = '/OGM';
const data = `${root}/data`;
const run = '/run';
const oldBuild = 'bld_01JX0000000000000000000001';
const build = 'bld_01JX0000000000000000000002';
const gameId = 'g_01JX0000000000000000000001';
const profile = { profileId: 'prf_00000000000000000000000001', name: 'Ada', color: 'red', createdAt: '' };
const second = { ...profile, profileId: 'prf_00000000000000000000000002', name: 'Sam' };

function fixture() {
  const files = new Map<string, string>();
  const fs: OgmFs = {
    readText: (path) => files.get(path) ?? null,
    writeAtomic: (path, contents) => {
      files.set(path, contents);
    },
    stat: (path) => (files.has(path) ? { isDir: false, size: Buffer.byteLength(files.get(path)!) } : null),
    list: (path) => [
      ...new Set(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1).split('/')[0]!),
      ),
    ],
    mkdirp: vi.fn(),
    free: () => 1_000_000_000,
    remove: (path) => {
      files.delete(path);
    },
    rename: vi.fn(),
    sha256: () => null,
  };
  function install(slug: string, title: string, buildId = build) {
    const directory = `${root}/games/${slug}/${buildId}`;
    fs.writeAtomic(`${root}/games/${slug}/current`, `${buildId}\n`);
    fs.writeAtomic(
      `${directory}/game.json`,
      JSON.stringify({
        v: 1,
        slug,
        title,
        buildId,
        gameId,
        kind: 'ogm',
        version: '1.2.3',
      }),
    );
    const entry = '/* installed game */';
    fs.writeAtomic(`${directory}/game.js`, entry);
    fs.writeAtomic(
      `${directory}/ogmpak.json`,
      JSON.stringify({
        v: 1,
        kind: 'ogm',
        profile: 'mini',
        entry: 'game.js',
        files: { 'game.js': { size: entry.length } },
      }),
    );
    return directory;
  }
  let state: UpdateState = { phase: 'idle', items: [], lastCheckedAt: null, account: 'Kevin' };
  let callback: (update: UpdateState) => void = () => undefined;
  let time = 0;
  let presented: PlayerView | undefined;
  const options: PlayerOptions = {
    fs,
    root,
    run,
    version: '0.4.0',
    preferences: openSettings(fs, root),
    now: () => time,
    network: () => ({ up: true, present: true, ip: '192.168.1.10' }),
    battery: () => ({ percent: 76 }),
    firmware: () => ({ name: 'spruce' }),
    confirm: (setting) => (setting === 'south' ? 'south' : 'east'),
    icon: vi.fn(),
    render: (view) => {
      presented = view;
    },
    exit: vi.fn(),
    log: vi.fn(),
    services: {
      updater: {
        state: () => state,
        invalidateCredential: vi.fn(),
        stagedUpdates: () => ({ games: [] }),
        applyStagedOnStart: async () => ({ restart: false }),
        markHealthy: vi.fn(),
        backgroundCheck: vi.fn(async () => {}),
        updateAll: vi.fn(async () => ({ restart: true })),
        onChange: (listen) => {
          callback = listen;
          return () => {};
        },
      },
      poll: vi.fn(),
      credential: () => 'Kevin',
      readSave: () => null,
      saveClaimUrl: () => 'https://ogm.invalid/connect/save-claim',
      profiles: () => [profile, second],
      addProfile: () => second,
      renameProfile: vi.fn(),
      removeProfile: vi.fn(),
      sync: async () => ({ status: 'synced', count: 0 }),
    },
  };
  return {
    fs,
    install,
    options,
    view: () => presented!,
    time: (value: number) => {
      time = value;
    },
    setState(next: UpdateState) {
      state = next;
      callback(next);
    },
  };
}

async function selectSecondPlayerSlot(f: ReturnType<typeof fixture>) {
  f.install('blobs', 'Blobs VS Blocks');
  const player = createPlayer(f.options);
  await player.start();
  player.press('down');
  player.press('confirm'); // Settings
  player.press('down');
  player.press('confirm'); // Players
  player.press('down');
  player.press('confirm'); // Sam
  player.press('down');
  player.press('confirm'); // Export Blobs save
  player.press('down');
  player.press('down');
  player.tick();
  expect(f.view().rows[f.view().focus]?.label).toBe('Slot 2');
  return player;
}

describe('handheld Player', () => {
  it('lists valid builds, sorts recent first and hands off the exact previous build', async () => {
    const f = fixture();
    const previous = f.install('blobs', 'Blobs VS Blocks', oldBuild);
    const broken = f.install('blobs', 'Incomplete Blobs');
    f.fs.writeAtomic(`${broken}/game.json`, 'invalid json');
    f.fs.writeAtomic(`${root}/games/blobs/previous`, oldBuild);
    f.install('chase', 'Dot Chase');
    f.install('alpha', 'Alpha');
    f.fs.writeAtomic(`${data}/recent.json`, '["blobs"]');
    expect(readLibrary(f.fs, root, f.options.log).map((game) => game.title)).toEqual([
      'Blobs VS Blocks',
      'Alpha',
      'Dot Chase',
    ]);
    const player = createPlayer(f.options);
    await player.start();
    player.tick();
    expect(f.view().rows[f.view().focus]?.label).toBe('Blobs VS Blocks');
    player.press('confirm');
    player.tick();
    expect(f.view().title).toBe("Who's playing?");
    player.press('right');
    player.press('confirm');
    expect(f.fs.readText(`${run}/next-game`)).toBe(`blobs\n${oldBuild}\n`);
    expect(JSON.parse(f.fs.readText(`${run}/session.json`)!)).toEqual({
      gameDir: previous,
      profileId: second.profileId,
    });
    expect(f.options.exit).toHaveBeenCalledWith(10);
  });

  it.each(['missing', 'truncated'])('uses the previous build when the current game.js is %s', (damage) => {
    const f = fixture();
    const previous = f.install('blobs', 'Working build', oldBuild);
    const current = f.install('blobs', 'Incomplete build');
    f.fs.writeAtomic(`${root}/games/blobs/previous`, oldBuild);
    if (damage === 'missing') f.fs.remove(`${current}/game.js`);
    else f.fs.writeAtomic(`${current}/game.js`, '/*');

    expect(readLibrary(f.fs, root, f.options.log)).toMatchObject([{ directory: previous, buildId: oldBuild }]);
  });

  it('reads a large supported pak manifest and its full release version', () => {
    const f = fixture();
    const directory = f.install('blobs', 'Blobs VS Blocks');
    const stampPath = `${directory}/game.json`;
    const version = '1.2.3-abcdefghijklmnopqrstuvwxyz';
    f.fs.writeAtomic(stampPath, JSON.stringify({ ...JSON.parse(f.fs.readText(stampPath)!), version }));
    const pakPath = `${directory}/ogmpak.json`;
    const pak = JSON.parse(f.fs.readText(pakPath)!);
    for (let index = 0; index < 5_000; index++) {
      pak.files[`media/extra-${index}.png`] = { size: 1, sha256: 'a'.repeat(64) };
    }
    const json = JSON.stringify(pak);
    expect(Buffer.byteLength(json)).toBeGreaterThan(512 * 1024);
    expect(Buffer.byteLength(json)).toBeLessThan(1024 * 1024);
    f.fs.writeAtomic(pakPath, json);

    expect(readLibrary(f.fs, root, f.options.log)).toMatchObject([{ directory, version }]);
  });

  it('shows paired and unpaired states, saves confirm preference and restores focus after Back', async () => {
    const f = fixture();
    f.install('blobs', 'Blobs VS Blocks');
    const player = createPlayer(f.options);
    await player.start();
    player.press('down');
    player.press('confirm');
    player.tick();
    expect(f.view().title).toBe('Settings');
    expect(f.view().rows.some(({ label }) => label === 'Paired to Kevin')).toBe(true);
    player.press('right');
    player.press('right');
    player.tick();
    expect(f.view().confirm).toBe('south');
    expect(JSON.parse(f.fs.readText(`${data}/player-settings.json`)!).confirmButton).toBe('south');
    player.press('down');
    player.press('confirm');
    player.press('back');
    player.tick();
    expect(f.view().rows[f.view().focus]?.label).toBe('Players');
    player.press('back');
    player.tick();
    expect(f.view().rows[f.view().focus]?.label).toBe('Settings');
    player.press('back');
    player.tick();
    expect(f.view().title).toBe('Quit OGM?');

    f.options.services.credential = () => null;
    const unpaired = createPlayer(f.options);
    await unpaired.start();
    unpaired.press('down');
    unpaired.press('confirm');
    unpaired.tick();
    expect(f.view().rows.some(({ label }) => label === 'Not paired')).toBe(true);
  });

  it('keeps the focused library row when cancelling Quit', async () => {
    const f = fixture();
    f.install('blobs', 'Blobs VS Blocks');
    const player = createPlayer(f.options);
    await player.start();
    player.press('down');
    player.press('back');
    player.press('confirm');
    player.tick();

    expect(f.view().rows[f.view().focus]?.label).toBe('Settings');
  });

  it('keeps the selected profile and slot focused when the save is missing', async () => {
    const f = fixture();
    const readSave = vi.fn(() => null);
    f.options.services.readSave = readSave;
    const player = await selectSecondPlayerSlot(f);

    player.press('confirm');
    player.tick();
    expect(readSave).toHaveBeenCalledExactlyOnceWith(gameId, second.profileId, '2');
    expect(f.view()).toMatchObject({ title: 'Export Blobs save', toast: 'No save in this slot.' });
    expect(f.view().rows[f.view().focus]?.label).toBe('Slot 2');

    player.press('back');
    player.tick();
    expect(f.view().title).toBe(second.name);
    expect(f.view().rows[f.view().focus]?.label).toBe('Export Blobs save');
  });

  it('offers the SD and Wi-Fi fallback when the complete signed save exceeds the QR cap', async () => {
    const f = fixture();
    const device = 'dev_00000000000000000000000001';
    const blocks = Array.from({ length: 96 }, (_, index) => createHash('sha256').update(String(index)).digest());
    const record: SaveRecord = signRecord(
      {
        v: 1,
        type: 'save',
        id: `${device}:11`,
        device,
        seq: 11,
        game: gameId,
        build,
        profile: second.profileId,
        at: '2026-12-12T12:00:00.000Z',
        clock: 'untrusted',
        slot: '2',
        reason: 'manual',
        baseRevision: 3,
        saveSchemaVersion: 1,
        data: { board: Buffer.concat(blocks).toString('base64url') },
      } satisfies Omit<SaveRecord, 'sig'>,
      nobleSigner(new Uint8Array(32).fill(3)),
    );
    f.options.services.readSave = () => record;
    const player = await selectSecondPlayerSlot(f);

    player.press('confirm');
    player.tick();
    expect(f.view().rows.map(({ label }) => label)).toEqual([
      'Save is too large for QR.',
      'Use SD card or Wi-Fi sync.',
    ]);
    expect(f.view()).toMatchObject({ title: 'Save QR', confirmHint: '', backHint: 'Cancel' });
    expect(f.view().saveQr).toBeUndefined();

    player.press('back');
    player.tick();
    expect(f.view().rows[f.view().focus]?.label).toBe('Slot 2');
  });

  it('queues paired auto-sync before the updater starts a download', async () => {
    const f = fixture();
    const sync = vi.fn(async () => ({ status: 'synced' as const, count: 0 }));
    const check = vi.fn(() => new Promise<void>(() => {}));
    f.options.services.sync = sync;
    f.options.services.updater.backgroundCheck = check;
    const player = createPlayer(f.options);
    await player.start();
    player.tick();
    f.time(1100);
    player.tick();

    expect(sync).toHaveBeenCalledOnce();
    expect(check).toHaveBeenCalledOnce();
    expect(sync.mock.invocationCallOrder[0]!).toBeLessThan(check.mock.invocationCallOrder[0]!);
  });

  it('focuses staged updates on boot and exits 75 after one confirm', async () => {
    const f = fixture();
    f.install('blobs', 'Blobs VS Blocks');
    f.options.services.updater.stagedUpdates = () => ({ games: ['blobs'] });
    const player = createPlayer(f.options);
    await player.start();
    player.tick();
    expect(f.view().rows[f.view().focus]).toMatchObject({ label: 'Update all', count: 1 });
    player.press('confirm');
    await vi.waitFor(() => expect(f.options.exit).toHaveBeenCalledWith(75));
  });

  it('refreshes installed cards after the updater marks a trial runtime healthy', async () => {
    const f = fixture();
    f.install('blobs', 'Blobs VS Blocks');
    f.options.services.updater.markHealthy = () => {
      f.install('loki', 'House of Loki');
    };
    const player = createPlayer(f.options);
    await player.start();
    player.tick();
    f.time(2050);
    player.tick();
    expect(f.view().rows.map(({ label }) => label)).toContain('House of Loki');
  });

  it('uses physical confirm/back with repeat only for held directions', () => {
    const held = new Set<HostButton>();
    const input = createPlayerInput(
      () => new Int32Array(),
      () => ({
        id: 'test',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [],
        buttons: HOST_BUTTONS.map((button) => ({ pressed: held.has(button), touched: false, value: 0 })),
      }),
      vi.fn(),
      'miyoo-mini-flip',
    );
    held.add('east');
    expect(input.poll(0, 'auto')).toBe('confirm');
    expect(input.poll(500, 'auto')).toBeUndefined();
    held.clear();
    input.poll(501, 'south');
    held.add('east');
    expect(input.poll(502, 'south')).toBe('back');
    held.clear();
    held.add('down');
    expect(input.poll(503, 'south')).toBe('down');
    expect(input.poll(902, 'south')).toBeUndefined();
    expect(input.poll(903, 'south')).toBe('down');
    expect(input.poll(1003, 'south')).toBe('down');
  });
});
