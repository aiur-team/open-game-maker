import type { DeviceProfile } from '@gm/device-sync/device';
import type { SaveRecord } from '@ogm/contracts/scores';

import { syncMessage, updateError, wifiHelp } from './copy.js';
import type { ConfirmSetting, PlayerButton } from './input.js';
import { readJson, readLibrary, readPointer, type InstalledGame } from './library.js';
import { runtimeVersion } from './library-check.js';
import type { PlayerView } from './render.js';
import { prepareSaveExport, saveSlots, showSaveFrame, type SaveExport } from './save-export.js';
import type { PlayerServices } from './services.js';
import type { openSettings } from './settings.js';
import type { OgmFs } from './update.js';
import { updateRow, gameBadge, type Row } from './library-view.js';

interface Network {
  up: boolean;
  present?: boolean;
  ip?: string | null;
}

export interface PlayerOptions {
  fs: OgmFs;
  root: string;
  run: string;
  version: string;
  services: PlayerServices;
  preferences: ReturnType<typeof openSettings>;
  now: () => number;
  network: () => Network;
  battery: () => { percent: number } | null;
  firmware: () => { name: string; version?: string | null };
  confirm: (setting: ConfirmSetting) => 'east' | 'south';
  icon: (game: InstalledGame) => ImageBitmap | undefined;
  render: (view: PlayerView) => void;
  exit: (status: number) => void;
  log: (message: string) => void;
}

type Screen =
  | 'library'
  | 'settings'
  | 'players'
  | 'profile'
  | 'save-slots'
  | 'save-qr'
  | 'name'
  | 'who'
  | 'dialog'
  | 'wifi'
  | 'pair'
  | 'about';
const confirmSettings = ['auto', 'east', 'south'] as const;
const nameKeys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ';
const clamp = (n: number, max: number) => Math.min(Math.max(0, n), Math.max(0, max));
const wifiStatus = (network: Network) =>
  network.ip
    ? 'Connected'
    : network.present === false
      ? 'Off'
      : network.up || network.present
        ? 'On, not connected'
        : 'Off';

export function createPlayer(options: PlayerOptions) {
  const { fs, root, run, services, preferences, now } = options;
  const { settings, save } = preferences;
  const { updater } = services;
  const runtime = `${root}/runtime`;
  const data = `${root}/data`;
  const files = new Map<string, ImageBitmap | undefined>();
  let games: InstalledGame[] = [];
  let entries: Row[] = [];
  const screens: Array<{ screen: Screen; focusId?: string }> = [{ screen: 'library' }];
  let focus = 0;
  let dirty = true;
  let started = false;
  let exiting = false;
  let network = options.network();
  let battery = options.battery()?.percent ?? null;
  let clockStarted = 0;
  let checkAt = Infinity;
  let healthyAt = Infinity;
  let refreshAt = Infinity;
  let toast: string | undefined;
  let toastUntil = 0;
  let update = updater.state();
  let account = services.credential();
  let syncFeedback = false;
  let updating = false;
  let staged: ReturnType<typeof updater.stagedUpdates> = { games: [] };
  let lastNotice: string | undefined;
  let selectedGame: InstalledGame | undefined;
  let selectedProfile: DeviceProfile | undefined;
  let saveExport: SaveExport | undefined;
  let profiles: DeviceProfile[] = [];
  let dialog: { title: string; accept: () => void } | undefined;
  let editor: { value: string; cursor: number } | undefined;
  let loadProfilesFailed = false;

  const screen = () => screens.at(-1)!.screen;
  function announce(message: string) {
    toast = message;
    toastUntil = now() + 3000;
    dirty = true;
  }

  function reloadProfiles() {
    try {
      profiles = services.profiles();
      loadProfilesFailed = false;
    } catch {
      profiles = [];
      loadProfilesFailed = true;
    }
  }

  function enter(next: Screen) {
    screens.at(-1)!.focusId = entries[focus]?.id;
    screens.push({ screen: next });
    focus = 0;
    rebuild();
  }

  function back() {
    if (screen() === 'save-qr') saveExport = undefined;
    screens.pop();
    focus = 0;
    rebuild(screens.at(-1)?.focusId);
  }

  function exportSave(game: InstalledGame, profile: DeviceProfile, slot: SaveRecord['slot']) {
    try {
      const record = services.readSave(game.gameId, profile.profileId, slot);
      if (!record) return announce('No save in this slot.');
      saveExport = prepareSaveExport(record, services.saveClaimUrl());
    } catch {
      return announce("Couldn't open this save.");
    }
    enter('save-qr');
  }

  function question(title: string, accept: () => void) {
    dialog = { title, accept };
    enter('dialog');
  }

  function restart() {
    update = { ...update, phase: 'restarting' };
    rebuild('$update');
    paint();
    exiting = true;
    options.exit(75);
  }

  function reloadLibrary() {
    staged = updater.stagedUpdates();
    games = readLibrary(fs, root, options.log);
    const directories = new Set(games.map((game) => game.directory));
    for (const dir of files.keys()) if (!directories.has(dir)) files.delete(dir);
  }

  function play(game: InstalledGame, profile: DeviceProfile) {
    const recent = readJson(fs, `${data}/recent.json`, 16 * 1024);
    const history = Array.isArray(recent)
      ? recent.filter((slug) => typeof slug === 'string' && slug !== game.slug)
      : [];
    fs.writeAtomic(`${data}/recent.json`, JSON.stringify([game.slug, ...history].slice(0, 200)));
    fs.writeAtomic(`${data}/last-profile`, `${profile.profileId}\n`);
    fs.writeAtomic(`${run}/session.json`, JSON.stringify({ profileId: profile.profileId, gameDir: game.directory }));
    fs.writeAtomic(`${run}/next-game`, `${game.slug}\n${game.buildId}\n`);
    exiting = true;
    options.exit(10);
  }

  function chooseGame(game: InstalledGame) {
    if (updating || update.phase === 'installing') return;
    if (game.kind === 'rom') return announce('This game needs a newer Player.');
    reloadProfiles();
    const first = profiles[0];
    if (!first) return announce("Couldn't open player profiles.");
    if (profiles.length === 1) return play(game, first);
    selectedGame = game;
    enter('who');
    const last = readPointer(fs, `${data}/last-profile`, /^prf_[A-Z0-9]{26}$/u);
    if (last) rebuild(last);
  }

  async function sync(requested: boolean) {
    if (exiting || (!requested && syncFeedback)) return;
    if (requested) {
      if (syncFeedback) return;
      syncFeedback = true;
      if (account && network.up) announce('Syncing…');
    }
    try {
      const result = await services.sync();
      if (requested && !exiting) announce(syncMessage(result));
    } finally {
      if (requested) syncFeedback = false;
    }
  }

  async function applyUpdates() {
    if (updating || exiting) return;
    updating = true;
    try {
      const result = await updater.updateAll();
      if (exiting) return;
      if (result.restart) restart();
      else {
        reloadLibrary();
        rebuild(entries[focus]?.id);
        if (update.error) announce(updateError(update.error.code, update.error.message));
      }
    } finally {
      updating = false;
    }
  }

  function checkOnline() {
    if (!network.up || exiting) return;
    const alreadyPaired = Boolean(account);
    // The launcher serves requests in order. Queue sync ahead of large update downloads.
    if (alreadyPaired) void sync(false);
    void updater.backgroundCheck().then(() => {
      if (!alreadyPaired && !exiting && account) return sync(false);
    });
  }

  function selectConfirm(delta: number) {
    const next =
      confirmSettings[clamp(confirmSettings.indexOf(settings.confirmButton) + delta, confirmSettings.length - 1)]!;
    save({ confirmButton: next });
  }

  function editName(profile?: DeviceProfile) {
    selectedProfile = profile;
    editor = { value: profile?.name ?? '', cursor: 0 };
    enter('name');
  }

  function editNameButton(button: PlayerButton) {
    if (!editor) return;
    const { cursor, value } = editor;
    if (button === 'back') return back();
    if (button === 'up' || button === 'down') editor.cursor = clamp(cursor + (button === 'up' ? -10 : 10), 38);
    if (button === 'left' || button === 'right') editor.cursor = clamp(cursor + (button === 'left' ? -1 : 1), 38);
    if (button === 'start' || (button === 'confirm' && cursor === 38)) {
      if (!value.trim()) return;
      if (selectedProfile) services.renameProfile(selectedProfile.profileId, value);
      else services.addProfile(value);
      reloadProfiles();
      if (selectedProfile) selectedProfile = profiles.find(({ profileId }) => profileId === selectedProfile?.profileId);
      return back();
    }
    if (button === 'confirm' && cursor === 37) editor.value = value.slice(0, -1);
    if (button === 'confirm' && cursor < 37 && value.length < 12) editor.value = value + nameKeys[cursor];
    dirty = true;
  }

  function previousVersion(): string | null {
    const version = readPointer(fs, `${runtime}/previous`, runtimeVersion);
    return version && version !== options.version && fs.stat(`${runtime}/${version}/run.sh`) ? version : null;
  }

  function usePrevious(version: string) {
    const old = readPointer(fs, `${runtime}/current`, runtimeVersion);
    if (!old || old === version || previousVersion() !== version) return;
    const badPath = `${runtime}/bad`;
    const bad = (fs.readText(badPath) ?? '')
      .split('\n')
      .filter((item) => runtimeVersion.test(item) && item !== version && item !== old);
    fs.writeAtomic(badPath, [old, ...bad].join('\n') + '\n');
    fs.writeAtomic(`${runtime}/current`, `${version}\n`);
    fs.writeAtomic(`${runtime}/previous`, `${old}\n`);
    fs.remove(`${runtime}/pending`);
    restart();
  }

  function rows(): Row[] {
    switch (screen()) {
      case 'library': {
        const row = updateRow(
          update,
          staged.games.length + Number(staged.runtime !== undefined),
          () => void applyUpdates(),
        );
        const gameRows: Row[] = games.map((game) => {
          const item = update.items.find((candidate) => candidate.kind === 'game' && candidate.key === game.slug);
          const badge = staged.games.includes(game.slug) ? 'Update ready' : gameBadge(game, item, Date.now());
          return {
            id: game.slug,
            kind: 'game',
            label: game.title,
            detail: `v${game.version}`,
            badge,
            press: () => chooseGame(game),
          };
        });
        return [
          ...(row ? [row] : []),
          ...(gameRows.length ? gameRows : [{ id: '$empty', label: 'No games installed' }]),
          {
            id: '$settings',
            kind: 'settings',
            label: 'Settings',
            split: true,
            press: () => {
              reloadProfiles();
              enter('settings');
            },
          },
          {
            id: '$sync',
            kind: 'sync',
            label: account ? 'Sync scores' : 'Pair to sync',
            split: true,
            press: () => {
              if (account) void sync(true);
              else enter('pair');
            },
          },
        ];
      }
      case 'settings': {
        const previous = previousVersion();
        return [
          {
            id: 'confirm',
            label: 'Confirm button',
            adjust: selectConfirm,
            segments: {
              labels: ['As printed', 'Right', 'Bottom'],
              selected: confirmSettings.indexOf(settings.confirmButton),
            },
            press: () =>
              save({ confirmButton: confirmSettings[(confirmSettings.indexOf(settings.confirmButton) + 1) % 3]! }),
          },
          {
            id: 'players',
            label: 'Players',
            detail: loadProfilesFailed ? 'Unavailable' : profiles.map((profile) => profile.name).join(', '),
            chevron: true,
            press: () => enter('players'),
          },
          {
            id: 'volume',
            label: 'Volume',
            volume: settings.mute ? 0 : settings.volume,
            adjust: (delta) => save({ mute: false, volume: clamp(Math.round(settings.volume * 10) + delta, 10) / 10 }),
            press: () => save({ mute: !settings.mute }),
          },
          {
            id: 'wifi',
            label: 'Wi-Fi',
            detail: wifiStatus(network),
            chevron: true,
            press: () => enter('wifi'),
          },
          { id: 'pair', label: account ? `Paired to ${account}` : 'Not paired', press: () => enter('pair') },
          {
            id: 'download',
            label: 'Download updates',
            toggle: settings.autoDownload,
            press: () => save({ autoDownload: !settings.autoDownload }),
          },
          {
            id: 'install',
            label: 'Install on start',
            toggle: settings.installOnStart,
            press: () => save({ installOnStart: !settings.installOnStart }),
          },
          ...(previous
            ? [
                {
                  id: 'rollback',
                  label: 'Use previous Player',
                  detail: previous,
                  press: () => question(`Switch to ${previous} and restart?`, () => usePrevious(previous)),
                },
              ]
            : []),
          { id: 'about', label: 'About', detail: options.version, chevron: true, press: () => enter('about') },
        ];
      }
      case 'players':
        return [
          ...profiles.map((profile) => ({
            id: profile.profileId,
            label: profile.name,
            chevron: true,
            press: () => {
              selectedProfile = profile;
              enter('profile');
            },
          })),
          { id: 'add', label: 'Add player', press: () => editName() },
        ];
      case 'profile':
        return [
          { id: 'rename', label: 'Rename', press: () => editName(selectedProfile) },
          ...(games.some(({ slug, kind }) => slug === 'blobs' && kind === 'ogm')
            ? [{ id: 'export', label: 'Export Blobs save', chevron: true, press: () => enter('save-slots') }]
            : []),
          ...(profiles.length > 1 && selectedProfile
            ? [
                {
                  id: 'remove',
                  label: 'Remove',
                  press: () => {
                    const profile = selectedProfile!;
                    question(`Remove ${profile.name}?`, () => {
                      services.removeProfile(profile.profileId);
                      reloadProfiles();
                      back();
                      back();
                    });
                  },
                },
              ]
            : []),
        ];
      case 'save-slots': {
        const game = games.find(({ slug, kind }) => slug === 'blobs' && kind === 'ogm');
        const profile = selectedProfile;
        if (!game || !profile) return [{ id: 'no-blobs', label: 'Blobs is unavailable.' }];
        return saveSlots.map(([slot, label]) => ({
          id: slot,
          label,
          press: () => exportSave(game, profile, slot),
        }));
      }
      case 'save-qr':
        return saveExport?.kind === 'unavailable'
          ? [
              { id: 'status', label: saveExport.message },
              { id: 'fallback', label: 'Use SD card or Wi-Fi sync.' },
            ]
          : [];
      case 'who':
        return profiles.map((profile) => ({
          id: profile.profileId,
          label: profile.name,
          press: () => play(selectedGame!, profile),
        }));
      case 'dialog':
        return [
          { id: 'no', label: 'No', press: back },
          { id: 'yes', label: 'Yes', press: () => dialog?.accept() },
        ];
      case 'wifi':
        return [
          {
            id: 'wifi',
            label: network.ip ? `Connected (${network.ip})` : wifiStatus(network),
          },
          { id: 'help', label: wifiHelp(options.firmware().name) },
        ];
      case 'pair':
        return [
          { id: 'pair', label: account ? `Paired to ${account}` : 'Not paired' },
          ...(!account ? [{ id: 'help', label: 'Download For my devices in OGM and copy it to this card.' }] : []),
        ];
      case 'about': {
        const firmware = options.firmware();
        return [
          { id: 'version', label: 'Player version', detail: options.version },
          { id: 'firmware', label: 'Firmware', detail: `${firmware.name} ${firmware.version ?? ''}`.trim() },
          { id: 'space', label: 'Free space', detail: `${(fs.free(root) / 1_000_000_000).toFixed(1)} GB` },
          ...(update.lastCheckedAt
            ? [{ id: 'checked', label: 'Last update check', detail: update.lastCheckedAt.slice(0, 10) }]
            : []),
        ];
      }
      case 'name':
        return [];
    }
  }

  function rebuild(previous?: string) {
    entries = rows();
    const index = previous === undefined ? -1 : entries.findIndex((row) => row.id === previous);
    focus = index < 0 ? clamp(focus, entries.length - 1) : index;
    dirty = true;
  }

  function paint() {
    const current = screen();
    const row = entries[focus];
    const titles: Record<Screen, string> = {
      library: 'OGM',
      settings: 'Settings',
      players: 'Players',
      profile: selectedProfile?.name ?? 'Player',
      'save-slots': 'Export Blobs save',
      'save-qr': 'Save QR',
      name: selectedProfile ? 'Rename player' : 'Add player',
      who: "Who's playing?",
      dialog: dialog?.title ?? '',
      wifi: 'Wi-Fi',
      pair: 'Pairing',
      about: 'About',
    };
    const confirmHint =
      current === 'library'
        ? row?.kind === 'game'
          ? 'Play'
          : row?.kind === 'update' && row.press
            ? 'Update'
            : row?.press
              ? 'Open'
              : ''
        : current === 'save-qr'
          ? saveExport?.kind === 'scanner'
            ? 'Start frames'
            : ''
          : current === 'name'
            ? 'Type'
            : row?.adjust
              ? 'Change'
              : row?.press
                ? 'Select'
                : '';
    const visibleRows = entries.map((entry, index) => {
      if (entry.kind !== 'game' || Math.abs(index - focus) > 6) return entry;
      const game = games.find(({ slug }) => slug === entry.id);
      if (!game) return entry;
      if (!files.has(game.directory)) files.set(game.directory, options.icon(game));
      return { ...entry, icon: files.get(game.directory) };
    });
    options.render({
      title: titles[current],
      library: current === 'library',
      account,
      wifi: network.up,
      battery,
      rows: visibleRows,
      focus,
      confirm: options.confirm(settings.confirmButton),
      confirmHint,
      backHint: current === 'library' ? 'Quit' : current === 'save-qr' ? 'Cancel' : 'Back',
      toast,
      ...(current === 'name' && editor ? { nameGrid: editor } : {}),
      ...(current === 'save-qr' && saveExport && 'qr' in saveExport ? { saveQr: saveExport.qr } : {}),
    });
    dirty = false;
  }

  updater.onChange((state) => {
    const hadUpdate = entries.some(({ id }) => id === '$update');
    const previous = entries[focus]?.id;
    update = state;
    account = services.credential();
    if (!started) return;
    rebuild(previous);
    if (screen() === 'library' && !hadUpdate && entries[0]?.id === '$update') focus = 0;
    if (state.notice && state.notice !== lastNotice) {
      lastNotice = state.notice;
      announce(state.notice);
    }
  });

  return {
    async start() {
      const result = await updater.applyStagedOnStart();
      started = true;
      if (result.restart) return restart();
      reloadLibrary();
      rebuild();
      if (entries[focus]?.id === '$empty') focus = 1;
      if (update.notice) {
        lastNotice = update.notice;
        announce(update.notice);
      }
    },
    press(button: PlayerButton) {
      if (!started || exiting) return;
      try {
        if (screen() === 'name') return editNameButton(button);
        if (button === 'back') {
          if (screen() === 'library')
            question('Quit OGM?', () => {
              exiting = true;
              options.exit(0);
            });
          else back();
          return;
        }
        if (screen() === 'save-qr') {
          if (button === 'confirm' && saveExport?.kind === 'scanner') {
            saveExport = showSaveFrame(saveExport.frames, 0, now());
            rebuild();
          }
          return;
        }
        const row = entries[focus];
        if (!row) return;
        if (button === 'up' || button === 'down') focus = clamp(focus + (button === 'up' ? -1 : 1), entries.length - 1);
        if (button === 'left' || button === 'right') {
          const delta = button === 'left' ? -1 : 1;
          if (row.adjust) row.adjust(delta);
          else if ((row.split && entries[focus + delta]?.split) || screen() === 'who')
            focus = clamp(focus + delta, entries.length - 1);
        }
        if (button === 'confirm') row.press?.();
        rebuild(entries[focus]?.id);
      } catch {
        announce("Couldn't save that change.");
      }
    },
    tick() {
      services.poll();
      if (!started || exiting) return;
      const at = now();
      if (!clockStarted) {
        clockStarted = at || 1;
        checkAt = clockStarted + 1000;
        healthyAt = clockStarted + 2000;
        refreshAt = clockStarted + 4000;
      }
      if (at >= checkAt) {
        checkAt = Infinity;
        checkOnline();
      }
      if (at >= healthyAt) {
        healthyAt = Infinity;
        updater.markHealthy();
        reloadLibrary();
        rebuild(entries[focus]?.id);
      }
      if (at >= refreshAt) {
        refreshAt = at + 4000;
        const next = options.network();
        const percent = options.battery()?.percent ?? null;
        const cameOnline = next.up && !network.up;
        const changed =
          next.up !== network.up || next.ip !== network.ip || next.present !== network.present || percent !== battery;
        network = next;
        battery = percent;
        if (cameOnline) checkOnline();
        if (changed) rebuild(entries[focus]?.id);
      }
      if (toast && at >= toastUntil) {
        toast = undefined;
        dirty = true;
      }
      if (saveExport?.kind === 'loop' && at >= saveExport.nextAt) {
        const { frames, index } = saveExport;
        saveExport = showSaveFrame(frames, (index + 1) % frames.length, at);
        rebuild();
      }
      if (dirty) paint();
    },
  };
}
