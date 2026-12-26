import { renderHook } from '@testing-library/react';
import { HostBridge } from '@gm/host';
import { BRIDGE_MAX_MSGS_PER_S } from '@ogm/contracts/bridge';
import { afterEach, expect, it, vi } from 'vitest';

import { useAutomaticSaveWrites } from './use-automatic-save-writes';

/*
 * #3861: a save lost in a rush of messages, over the app's real connection to a game. The game believes it was written,
 * so only the app can ask for it again.
 */
const origin = 'https://games.example.test';
const viewport = { w: 390, h: 844, dpr: 3, safe: [0, 0, 0, 0] as [number, number, number, number] };
const hello = {
  protocol: 1,
  capabilities: [],
  mode: 'play' as const,
  build: 'draft' as const,
  playerIndex: 0,
  viewport,
};
const manifest = {
  id: 'game',
  sdk: '^1.0.0',
  title: 'Game',
  inputs: { actions: { move: 'stick' as const } },
  presentation: { orientation: 'landscape' as const, minLogical: { w: 640, h: 360 }, fit: 'responsive' as const },
  view: 'iso' as const,
  dimension: '3d' as const,
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  saves: true,
  saveSchema: 1,
  overrides: { aliases: {}, retired: [] },
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});

async function play({ inRoom = false } = {}) {
  let game!: MessagePort;
  const source = { postMessage: (_hello: string, _origin: string, [port]: MessagePort[]) => (game = port!) };
  const iframe = { contentWindow: source } as unknown as HTMLIFrameElement;
  const bridge = new HostBridge({ iframe, origin, role: () => 'owner', hello });
  cleanups.push(() => bridge.close());
  const greeting = { v: 1, id: 'game-hello', t: 'hello', payload: { protocol: 1 } };
  const event = new MessageEvent('message', { data: JSON.stringify(greeting), origin });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
  const send = (id: string, t: string, payload: unknown, replyTo?: string) =>
    game.postMessage(JSON.stringify({ v: 1, id, t, payload, ...(replyTo && { replyTo }) }));
  let progress = 0;
  send('ready', 'ready', { protocol: 1, manifest, marks: [['boot', 1]] });
  await bridge.whenReady;
  game.onmessage = ({ data }) => {
    const message = JSON.parse(String(data)) as { id: string; t: string };
    if (message.t === 'save.capture')
      send('captured', 'save.captured', { save: { saveSchemaVersion: 1, data: { progress } } }, message.id);
  };

  const written: unknown[] = [];
  const frame = {
    state: () => ({ bridgeState: 'ready', dropped: bridge.dropped, manifest }),
    onSaveWrite: (callback: (save: unknown) => void) => bridge.on('save.write', callback),
    captureSave: () => bridge.captureSave(),
  };
  const options = {
    frame,
    gameId: 'game',
    saves: true,
    savesAvailable: true,
    saveWritesDisabled: false,
    inRoom,
    saveApi: {
      localFirst: true,
      write: vi.fn(async (_game, _slot, save: { data: { progress: number } }) => written.push(save.data.progress)),
      list: vi.fn().mockResolvedValue({ available: true, value: { slots: [] } }),
    },
    saveQueueRef: { current: Promise.resolve() },
    saveContextRef: { current: {} },
    saveAction: { current: undefined },
    manualRestoreFrame: { current: undefined },
    slotsRef: { current: undefined },
    listGeneration: { current: 0 },
    setSlots: vi.fn(),
    toast: vi.fn(),
  } as unknown as Parameters<typeof useAutomaticSaveWrites>[0];
  const view = renderHook(() => useAutomaticSaveWrites(options));
  cleanups.push(view.unmount);

  const save = (next: number) => {
    progress = next;
    send(`save-${next}`, 'save.write', { saveSchemaVersion: 1, data: { progress }, reason: 'interval' });
  };
  /** As many messages as the app takes at once, then the save. Its clock stands still, so nothing refills. */
  const saveInARush = async (next: number) => {
    // First let the bucket win back the message taken just before: on a fast machine it is still one short (#4284).
    await new Promise((resolve) => setTimeout(resolve, 10));
    const now = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now);
    for (let n = 0; n < BRIDGE_MAX_MSGS_PER_S; n += 1) {
      const frames = [{ seq: n, tick: n, axes: [0, 0], buttons: 0 }];
      send(`move-${n}`, 'net.inputs', { epoch: 'round', seat: 0, firstTick: n, frames });
    }
    save(next);
    await vi.waitFor(() => expect(bridge.dropped).toBe(1));
    clock.mockRestore();
  };
  return { save, saveInARush, written };
}

it('asks for a save that was lost in a rush', async () => {
  const { save, saveInARush, written } = await play();
  save(1);
  await vi.waitFor(() => expect(written).toEqual([1]));
  await saveInARush(2);
  expect(written).toEqual([1]);
  await vi.waitFor(() => expect(written).toEqual([1, 2]), { timeout: 4_000 });
});

it.each([
  ['in a room', { inRoom: true }, 1],
  ['before the game has saved', {}, 0],
])('asks for nothing %s', async (_case, how, first) => {
  const { save, saveInARush, written } = await play(how);
  if (first) save(first);
  await vi.waitFor(() => expect(written).toHaveLength(first));
  await saveInARush(2);
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(written).not.toContain(2);
});
