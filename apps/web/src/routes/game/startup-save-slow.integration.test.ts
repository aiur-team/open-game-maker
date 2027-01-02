import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Outbox } from '@gm/sdk/saves';
import type { GameManifest, SaveData } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import { PlayerSaves, SAVE_CONFLICT } from './player-saves';
import { readAway, type AwaySnapshot } from './away-storage';
import { lendRemount, saveOptions, UNFETCHED_SAVE } from './startup-save';

/*
 * A slow line (core #4784): the app's own save list and save calls have their own limit and one retry. When the stored
 * save still does not come, the player is asked, and nothing saved in that session can replace the stored one.
 */

const manifest = { saves: true, saveSchema: 1 } as GameManifest;
const scope = { userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' };
const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown> & {
  IDBFactory: new () => IDBFactory;
};

/** The server's side: its save, and how long each request waits (`Infinity`: no answer until aborted). */
let stored: { level: number; revision: number } | undefined;
let waits: { list: number[]; save: number[] };
let calls: { list: number; save: number };
let online: boolean;
let saves: PlayerSaves;
let running: SaveData<unknown>;
const remount = vi.fn();
const frame = {
  confirmSaveRecovery: vi.fn(),
  captureSave: vi.fn(async () => running),
  state: () => ({ manifest }),
} as unknown as GameFrameController;
let giveBack: () => void;

const later = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((done, fail) => {
    signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
    if (ms === 0) done();
    else if (ms !== Infinity) setTimeout(done, ms);
  });

async function server(input: string, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(input, 'https://ogm.test');
  if (!online) throw new TypeError('Failed to fetch');
  if (pathname.endsWith('/lease')) return Response.json({ expiresAt: 'later' });
  if (init?.method === 'PUT') {
    const head = stored?.revision ?? 0;
    if (Number(new Headers(init.headers).get('if-match')) !== head)
      return Response.json({ headRevision: head }, { status: 409 });
    stored = { level: -1, revision: head + 1 };
    return Response.json({ revision: stored.revision });
  }
  const kind = pathname.endsWith('/saves/auto') ? 'save' : 'list';
  calls[kind] += 1;
  await later(waits[kind].shift() ?? 0, init?.signal);
  if (kind === 'list')
    return Response.json({
      slots: stored ? [{ slotId: 'auto', kind: 'auto', headRevision: stored.revision, status: 'ok' }] : [],
    });
  return new Response(JSON.stringify({ saveSchemaVersion: 1, data: { level: stored!.level } }), {
    headers: { 'x-save-revision': String(stored!.revision) },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
  for (const [name, value] of Object.entries(fakeIndexedDb)) if (name.startsWith('IDB')) vi.stubGlobal(name, value);
  vi.stubGlobal('indexedDB', new fakeIndexedDb.IDBFactory());
  vi.stubGlobal('fetch', vi.fn(server));
  stored = { level: 8, revision: 5 };
  waits = { list: [], save: [] };
  calls = { list: 0, save: 0 };
  online = true;
  running = { saveSchemaVersion: 1, data: { level: 1 } };
  saves = new PlayerSaves(scope);
  giveBack = lendRemount(remount, () => frame);
});

afterEach(async () => {
  giveBack();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
  const closed = vi.spyOn(Outbox.prototype, 'close');
  saves.dispose();
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  closed.mockRestore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const open = (room: { current: string | undefined } = { current: undefined }, away?: AwaySnapshot) =>
  saveOptions('game_one', room, { current: false }, away, undefined, undefined, saves, 'user_one');
/** What the frame does with a start: the save, or the error handed to the player. */
async function start(options = open(), game = manifest) {
  try {
    return await options.startupRestore(game);
  } catch (error) {
    options.onStartupRestoreError(error);
    return undefined;
  }
}
/** Time in steps: the device's storage answers in real time between them. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 500) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(Math.min(500, left));
  }
}
const texts = () => notifyState().toasts.map(({ text }) => text);
const notice = () => notifyState().toasts.find(({ text }) => text === UNFETCHED_SAVE);
const choose = (label: string) => {
  const toast = notice()!;
  dismissToast(toast.id);
  toast.choices!.find((choice) => choice.label === label)!.choose();
};
async function noAnswer(kind: 'list' | 'save' = 'list') {
  waits[kind] = [Infinity, Infinity];
  const started = start();
  await pass(41_000);
  await started;
}

it('asks for the save list before the game is ready', async () => {
  const options = open();
  await vi.waitFor(() => expect(calls.list).toBe(1));
  await expect(start(options)).resolves.toMatchObject({ data: { level: 8 } });
  expect(calls).toEqual({ list: 1, save: 1 });
});

it('waits for a slow list', async () => {
  waits.list = [15_000];
  const started = start();
  await pass(15_500);
  await expect(started).resolves.toMatchObject({ data: { level: 8 } });
  expect(calls.list).toBe(1);
  expect(texts()).toEqual([]);
});

it('waits for a slow save', async () => {
  waits.save = [15_000];
  const started = start();
  await pass(15_500);
  await expect(started).resolves.toMatchObject({ data: { level: 8 } });
  expect(calls.save).toBe(1);
  expect(texts()).toEqual([]);
});

it.each(['list', 'save'] as const)('asks once more when the %s gets no answer', async (kind) => {
  waits[kind] = [Infinity];
  const started = start();
  await pass(21_000);
  await expect(started).resolves.toMatchObject({ data: { level: 8 } });
  expect(calls[kind]).toBe(2);
  expect(texts()).toEqual([]);
});

it('asks the player when both tries fail, with Try again first, and saves nothing until then', async () => {
  await noAnswer();
  expect(calls).toEqual({ list: 2, save: 0 });
  expect(texts()).toEqual([UNFETCHED_SAVE]);
  expect(notice()).toMatchObject({ stays: true });
  expect(notice()!.choices!.map(({ label }) => label)).toEqual(['Try again', 'Play without it']);
  expect(frame.confirmSaveRecovery).not.toHaveBeenCalled();
});

it('stops waiting after 50 seconds in all', async () => {
  waits = { list: [19_000], save: [Infinity, Infinity] };
  const started = start();
  await pass(50_500);
  await started;
  expect(notice()).toBeDefined();
});

it('opens the stored save on Try again', async () => {
  await noAnswer();
  choose('Try again');
  expect(remount).toHaveBeenCalledOnce();
  await expect(start()).resolves.toMatchObject({ data: { level: 8 } });
});

it.each<[string, Partial<AwaySnapshot>, object, string | undefined, AwaySnapshot | undefined]>([
  ['a player who was in play under the pause menu', {}, {}, undefined, { buildId: 'build_one', at: 1 }],
  ['a player who was in the menus as usual', { inPlay: false }, {}, undefined, undefined],
  [
    'a player of a game that names its run under the pause menu too (#5229)',
    {},
    { comeBack: { run: ['run'] } },
    undefined,
    { buildId: 'build_one', at: 1 },
  ],
  ['a player who is in a room by now as usual', {}, {}, 'room_one', undefined],
])('brings %s back on Try again (#5337)', async (_name, left, game, joined, note) => {
  sessionStorage.clear();
  waits.list = [Infinity, Infinity];
  const room: { current: string | undefined } = { current: undefined };
  const started = start(open(room, { buildId: 'build_one', at: 1, ...left }), { ...manifest, ...game });
  await pass(41_000);
  await started;
  room.current = joined;
  choose('Try again');
  expect(remount).toHaveBeenCalledOnce();
  expect(readAway('game_one', 'build_one', 'user_one')).toEqual(note);
});

// With the list here and only the save missing, the app knows the stored version: it must not name it.
it.each(['list', 'save'] as const)(
  'never replaces the stored save when the %s did not come, and offers both',
  async (kind) => {
    await noAnswer(kind);
    choose('Play without it');
    // What was played before the answer is saved at once; the game would not send it again.
    await vi.waitFor(() => expect(texts()).toContain(SAVE_CONFLICT));
    expect(frame.confirmSaveRecovery).toHaveBeenCalledOnce();
    // The game's next save goes out with the head the menu's list knows by then: still no overwrite.
    await saves
      .write('game_one', 'auto', { saveSchemaVersion: 1, data: { level: 2 } }, 5, {
        branch: 'main',
        buildId: 'build_one',
      })
      .catch(() => undefined);
    await saves.start();
    expect(stored).toEqual({ level: 8, revision: 5 });
    const { cloud, local } = await saves.recovery!.snapshot();
    expect(cloud?.headRevision).toBe(5);
    expect(local.length).toBeGreaterThan(0);
  },
);

it('keeps the session on the device while offline, and sends it when the line is back', async () => {
  stored = undefined;
  await noAnswer();
  online = false;
  choose('Play without it');
  await vi.waitFor(async () => expect((await saves.local('auto'))?.save.data).toEqual({ level: 1 }));
  expect(stored).toBeUndefined();
  online = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(stored).toMatchObject({ revision: 1 }));
});

it('does not take a match into the player save when the answer comes in a room', async () => {
  const room: { current: string | undefined } = { current: undefined };
  waits.list = [Infinity, Infinity];
  const started = start(open(room));
  await pass(41_000);
  await started;
  room.current = 'room_one';
  choose('Play without it');
  await vi.waitFor(() => expect(frame.confirmSaveRecovery).toHaveBeenCalledOnce());
  expect(frame.captureSave).not.toHaveBeenCalled();
});
