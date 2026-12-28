import type { GameManifest, MultiplayerHooks } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import type { ExternalGameAdapter } from '../external/boot.js';
import { externalManifest } from '../external/boot-manifest.js';
import { createNetController } from './engine-owned.js';

const net = { authority: 'host', maxSeats: 4, whenPlayerAway: 'play-on' } as const;
const manifest = {
  id: 'fixture',
  inputs: { actions: {} },
  capabilities: ['external-game'],
  net,
} as unknown as GameManifest;

// A guest that waits for the host's pictures would pass its input on instead of playing, and a host would send empty ones.
it('leaves the match to an imported engine that carries it', () => {
  const send = vi.fn();
  const heard = vi.fn();
  const setLocalPlayerIndex = vi.fn();
  const hooks: MultiplayerHooks = { spawn() {}, despawn() {}, snapshot: vi.fn(), applySnapshot() {}, hud: () => ({}) };
  const nothing = { acceptInput() {}, syncPlayers() {}, setLocalPlayerIndex, recordEvent() {}, now: () => 0 };
  const options = { manifest, hooks, localPlayerIndex: 0, send, ...nothing };
  const controller = createNetController(options);
  controller.net.onEvent(heard);
  const players = [0, 1].map((playerIndex) => ({ playerIndex, name: 'P', connected: true }));
  controller.handleMessage('net.players', { local: 1, players });
  controller.handleMessage('net.role', { role: 'peer' });
  expect(controller.stepLocally).toBe(true);
  // The engine takes the keys of player 0 alone.
  expect(setLocalPlayerIndex).not.toHaveBeenCalledWith(1);
  for (let tick = 1; tick < 9; tick++) controller.afterStep(tick);
  controller.handleMessage('net.event', {
    epoch: 'm',
    id: 'a',
    seq: 1,
    from: 0,
    target: 'all',
    data: btoa('not JSON'),
  });
  expect(send).not.toHaveBeenCalled();
  expect(heard).not.toHaveBeenCalled();
  expect(controller.diagnostics.dropped).toBe(0);
  const other = createNetController({ ...options, manifest: { ...manifest, capabilities: [] } });
  expect(() => other.handleMessage('net.players', { local: 1, players })).not.toThrow();
  expect(setLocalPlayerIndex).toHaveBeenCalledWith(1);
});

it('still lets the engine leave the room', async () => {
  const send = vi.fn();
  const hooks: MultiplayerHooks = { spawn() {}, despawn() {}, snapshot: vi.fn(), applySnapshot() {}, hud: () => ({}) };
  const nothing = { acceptInput() {}, syncPlayers() {}, setLocalPlayerIndex() {}, recordEvent() {}, now: () => 0 };
  const options = { manifest, hooks, localPlayerIndex: 0, send, ...nothing };
  const controller = createNetController(options);
  const left = controller.net.leaveRoom();
  const [type, { requestId }] = send.mock.calls[0] as [string, { requestId: string }];
  expect(type).toBe('net.room.leave');
  controller.handleMessage('net.room.result', { requestId, ok: true });
  await expect(left).resolves.toBeUndefined();
});

// A game whose engine ignores the room would show an invitation that leads nowhere.
it('accepts a manifest with rooms only from an engine that carries the match, and only as it can play it', () => {
  const base = { ...manifest, saves: false, controls: [], editorPanels: [] } as unknown as GameManifest;
  const adapter = { input: {} } as unknown as ExternalGameAdapter;
  const read = (more: object, from = base) =>
    externalManifest({ manifest: from, adapter: { ...adapter, ...more }, build: 'published' }, 'published');
  expect(() => read({})).toThrow('External multiplayer');
  expect(read({ carriesMatch: true }).net).toEqual(net);
  expect(() => read({ carriesMatch: true }, { ...base, net: { ...net, whenPlayerAway: 'pause' } })).toThrow();
});
