import { DeviceStore, type WriteSaveInput } from '@gm/device-sync/device';
import type { HostToGame } from '@ogm/contracts/bridge';
import type { SaveData } from '@ogm/contracts/game';
import type { HostBinding } from '@ogm/contracts/input';

import type { Native } from './native.js';
import type { NativeIncoming } from './validate.js';

type Settings = Extract<HostToGame, { t: 'settings' }>['payload'];
type ScoreSubmit = Extract<NativeIncoming, { t: 'score.submit' }>['payload'];
type ScoreQuery = Extract<NativeIncoming, { t: 'score.query' }>['payload'];
type ScoreResult = Extract<HostToGame, { t: 'score.result' }>['payload'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const key = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(value) && !value.endsWith('.');

function decode(text: string | null): Record<string, unknown> {
  if (text === null) return {};
  const value = JSON.parse(text) as unknown;
  if (!isObject(value)) throw new TypeError('Invalid Mini Player settings file');
  return value;
}

const bounded = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;

export function playerSettings(raw: Record<string, unknown>): Settings & { confirmButton?: 'auto' | 'south' | 'east' } {
  const gameOptions = isObject(raw.gameOptions)
    ? Object.fromEntries(
        Object.entries(raw.gameOptions).filter(
          ([, value]) =>
            typeof value === 'boolean' ||
            typeof value === 'string' ||
            (typeof value === 'number' && Number.isFinite(value)),
        ),
      )
    : undefined;
  const confirm = raw.confirmButton;
  return {
    mute: raw.mute === true,
    volume: bounded(raw.volume, 0.8),
    musicVolume: bounded(raw.musicVolume, 0.8),
    textScale:
      typeof raw.textScale === 'number' && Number.isFinite(raw.textScale) && raw.textScale > 0 ? raw.textScale : 1,
    reduceMotion: raw.reduceMotion === true,
    reduceFlash: raw.reduceFlash === true,
    shakeStrength: bounded(raw.shakeStrength, 1),
    effectIntensity: bounded(raw.effectIntensity, 1),
    ...(gameOptions === undefined ? {} : { gameOptions: gameOptions as Settings['gameOptions'] }),
    ...(confirm === 'auto' || confirm === 'east' || confirm === 'south' ? { confirmButton: confirm } : {}),
  };
}

async function readAsset(native: Native, name: string): Promise<Record<string, unknown>> {
  const response = await native.fetchAsset(name);
  return response.ok ? decode(await response.text()) : {};
}

const saveReasons = new Set(['checkpoint', 'hidden', 'interval', 'manual', 'migration', 'pause', 'update']);

export async function openPlayerSession(options: Native) {
  const { native } = options;
  const root = native.sys.env('OGM_ROOT');
  const run = native.sys.env('OGM_RUN');
  if (!root || !run) throw new Error('Mini Player requires its card and session directories');
  const platform = options.platform(root);
  const [stamp, portable, pak] = await Promise.all([
    readAsset(options, 'game.json'),
    readAsset(options, 'portable.json'),
    readAsset(options, 'ogmpak.json'),
  ]);
  if (!key(stamp.gameId) || !key(stamp.buildId))
    throw new Error('Installed game metadata is missing its game or build ID');
  const store = DeviceStore.open(platform, undefined, native.version);
  const session = decode(platform.fs.readText(`${run}/session.json`));
  const profiles = store.profiles();
  const profile =
    session.profileId === undefined ? profiles[0] : profiles.find(({ profileId }) => profileId === session.profileId);
  if (!profile) throw new Error('The selected Player profile is missing');
  const scope = {
    gameId: stamp.gameId,
    build: stamp.buildId,
    ...(key(stamp.releaseId) ? { release: stamp.releaseId } : {}),
    profileId: profile.profileId,
  };
  const test = native.replayRecord !== undefined || session.build === 'test';
  let rawSettings: Record<string, unknown> = {};
  try {
    rawSettings = decode(platform.fs.readText(`${root}/data/player-settings.json`));
  } catch {
    // Match the Player library's defaults when saved settings cannot be read.
  }
  const settings = playerSettings(rawSettings);
  const bindings: Record<string, HostBinding> = Object.create(null) as Record<string, HostBinding>;
  if (isObject(portable.pad)) {
    for (const [action, button] of Object.entries(portable.pad)) {
      if (typeof button === 'string') bindings[action] = button as HostBinding;
    }
  }
  const boards = new Map<string, 'asc' | 'desc'>();
  for (const group of [portable.scoreboards, pak.scoreboards]) {
    if (!Array.isArray(group)) continue;
    for (const board of group) {
      if (isObject(board) && typeof board.key === 'string' && (board.order === 'asc' || board.order === 'desc')) {
        boards.set(board.key, board.order);
      }
    }
  }

  return {
    build: test ? ('test' as const) : ('published' as const),
    settings,
    bindings,
    restore(): SaveData<unknown> | null {
      const save = test ? null : store.readSave(scope.gameId, scope.profileId, 'auto');
      return save ? { saveSchemaVersion: save.saveSchemaVersion, data: save.data } : null;
    },
    save(value: SaveData<unknown> & { reason?: unknown }): void {
      if (test) return;
      const reason =
        typeof value.reason === 'string' && saveReasons.has(value.reason)
          ? (value.reason as WriteSaveInput['reason'])
          : 'checkpoint';
      store.writeSave({
        ...scope,
        slot: 'auto',
        reason,
        saveSchemaVersion: value.saveSchemaVersion,
        data: value.data,
        baseRevision: store.remoteSaveHead(scope.gameId, scope.profileId, 'auto'),
      });
    },
    submit(payload: ScoreSubmit): ScoreResult {
      const { requestId, board, value, run: scoreRun } = payload;
      if (!boards.has(board)) return { requestId, ok: false, error: 'unknown_board' };
      if (test) return { requestId, ok: true, submit: { id: requestId, status: 'test', personalBest: false } };
      const order = boards.get(board)!;
      const before = store.bests(scope.gameId, board, order, scope.profileId);
      const score = store.appendScore({ ...scope, board, value, player: profile.name, run: scoreRun });
      const personalBest = before === null || (order === 'asc' ? value < before : value > before);
      return { requestId, ok: true, submit: { id: score.id, status: 'accepted', personalBest } };
    },
    query(payload: ScoreQuery): ScoreResult {
      const { board, requestId } = payload;
      const order = boards.get(board);
      if (!order) return { requestId, ok: false, error: 'unknown_board' };
      const rows = store
        .top(scope.gameId, board, {
          order,
          limit: payload.kind === 'best' ? 1 : payload.limit,
          ...(payload.scope === 'mine' ? { profileId: scope.profileId } : {}),
        })
        .map(({ player, value, at, source, profileId }) => ({
          player,
          value,
          at,
          source,
          mine: profileId === scope.profileId,
        }));
      return { requestId, ok: true, rows };
    },
    logFault(error: { message: string; stack?: string }) {
      platform.fs.appendText(
        `${run}/faults.log`,
        `${JSON.stringify({ message: error.message.slice(0, 500), stack: error.stack?.slice(0, 4000) })}\n`,
      );
    },
    finish(stats: { ticks: number; fpsAvg: number; fpsMin1s: number; peakHeapBytes: number }) {
      const game = key(stamp.slug) ? stamp.slug : scope.gameId;
      platform.fs.writeAtomic(`${root}/data/last-session.json`, JSON.stringify({ game, ...stats }));
    },
  };
}

export type PlayerSession = Awaited<ReturnType<typeof openPlayerSession>>;
