import { BridgeError } from '@ogm/iframe-bridge';
import type { Envelope, HostToGame } from '@ogm/contracts/bridge';
import { expect, it, vi } from 'vitest';
import type { ReadyPayload } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';
import { createLiveEditBridge, liveEditFrameControls } from './live-edit.js';

const scene = {
  schemaVersion: 1 as const,
  game: 'game',
  scene: 'room',
  packAdapter: 'test',
  layers: {},
  objects: {},
  hd2d: {},
};

function liveReady() {
  const message = ready();
  const payload = message.payload as { manifest: { capabilities: string[] } };
  payload.manifest.capabilities.push('live-edit');
  return message;
}

it('requires edit access and live-edit support before sending a mode or scene request', async () => {
  const watcher = harness(() => 'watcher');
  watcher.inbound(liveReady());
  await watcher.bridge.whenReady;
  await expect(watcher.bridge.liveEdit.changeMode('edit')).rejects.toThrow();
  await expect(watcher.bridge.liveEdit.applyScene(scene)).rejects.toThrow();
  expect(watcher.requests).toHaveLength(0);
  watcher.bridge.close();

  const legacy = harness(() => 'owner');
  legacy.inbound(ready());
  await legacy.bridge.whenReady;
  await expect(legacy.bridge.liveEdit.changeMode('edit')).rejects.toThrow();
  await expect(legacy.bridge.liveEdit.applyScene(scene)).rejects.toThrow();
  expect(legacy.requests).toHaveLength(0);
  legacy.bridge.close();

  const privatePlay = harness(() => 'owner', { ownedData: true });
  privatePlay.inbound(liveReady());
  await privatePlay.bridge.whenReady;
  await expect(privatePlay.bridge.liveEdit.changeMode('edit')).rejects.toThrow();
  await expect(privatePlay.bridge.liveEdit.applyScene(scene)).rejects.toThrow();
  expect(privatePlay.requests).toHaveLength(0);
  privatePlay.bridge.close();
});

it('confirms the requested mode and scene updates for an editor', async () => {
  const test = harness(() => 'editor');
  test.inbound(liveReady());
  await test.bridge.whenReady;
  await test.bridge.liveEdit.changeMode('edit');
  await test.bridge.liveEdit.applyScene(scene);
  await test.bridge.liveEdit.changeMode('play');
  expect(test.requests.map((request) => request.t)).toEqual(['mode:edit', 'scene.apply', 'mode:play']);
  test.bridge.close();
});

it('says in the words of the game why it does not take a scene edit', async () => {
  const response = { v: 1, id: 'no', t: 'scene.applied', payload: { ok: false, error: 'The door has to stay free' } };
  const test = harness(() => 'editor', {}, false, response);
  test.inbound(liveReady());
  await test.bridge.whenReady;
  await test.bridge.liveEdit.changeMode('edit');
  await expect(test.bridge.liveEdit.applyScene(scene)).rejects.toThrow('The door has to stay free');
  test.bridge.close();
});

it('rejects new scene edits as soon as Play is requested', async () => {
  const test = harness(() => 'editor');
  test.inbound(liveReady());
  await test.bridge.whenReady;
  await test.bridge.liveEdit.changeMode('edit');
  await test.bridge.liveEdit.applyScene(scene);
  const queued = test.bridge.liveEdit.applyScene({ ...scene, scene: 'second' });
  const play = test.bridge.liveEdit.changeMode('play');
  await expect(test.bridge.liveEdit.applyScene({ ...scene, scene: 'late' })).rejects.toThrow('not ready');
  await queued;
  await play;
  expect(test.requests.map((request) => request.t)).toEqual(['mode:edit', 'scene.apply', 'scene.apply', 'mode:play']);
  test.bridge.close();
});

it('loads a scene only after earlier live snapshots have been applied', async () => {
  const test = harness(() => 'editor');
  const readyMessage = liveReady();
  (readyMessage.payload as { sceneLoading: boolean }).sceneLoading = true;
  test.inbound(readyMessage);
  await test.bridge.whenReady;
  await test.bridge.liveEdit.changeMode('edit');
  await test.bridge.liveEdit.applyScene(scene);
  const pending = test.bridge.liveEdit.applyScene({ ...scene, scene: 'second' });
  const load = test.bridge.liveEdit.loadScene({ rev: 1, doc: scene });
  await Promise.all([pending, load]);
  expect(test.requests.map((request) => request.t)).toEqual([
    'mode:edit',
    'scene.apply',
    'scene.apply',
    'editor.scene.load',
  ]);
  test.bridge.close();
});

it('waits for a pending design acknowledgement before sending Play', async () => {
  const requests: string[] = [];
  let finish!: (reply: Envelope<string, unknown>) => void;
  const request = (message: HostToGame): Promise<Envelope<string, unknown>> => {
    requests.push(message.t);
    if (message.t === 'design.apply')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return Promise.resolve({
      v: 1,
      id: 'ack',
      t: 'mode.changed',
      payload: { mode: message.t === 'mode:edit' ? 'edit' : 'play', ok: true },
    });
  };
  const api = createLiveEditBridge({
    ready: () => liveReady().payload as ReadyPayload,
    role: () => 'owner',
    nextId: () => 'request',
    request,
    loadScene: async () => {},
    fatal: vi.fn(),
  });
  await api.changeMode('edit');
  const design = api.applyDesign({ rev: 3, doc: {}, patches: [] });
  const play = api.changeMode('play');
  expect(requests).toEqual(['mode:edit', 'design.apply']);
  finish({ v: 1, id: 'design', t: 'design.applied', payload: { rev: 3, result: 'live' } });
  await Promise.all([design, play]);
  expect(requests).toEqual(['mode:edit', 'design.apply', 'mode:play']);
});

it('blocks Play when a design update overflows until a newer update succeeds', async () => {
  let finish!: (reply: Envelope<string, unknown>) => void;
  let first = true;
  const request = (message: HostToGame): Promise<Envelope<string, unknown>> => {
    if (message.t === 'design.apply') {
      const reply = {
        v: 1 as const,
        id: 'design',
        t: 'design.applied',
        payload: { rev: message.payload.rev, result: 'live' },
      };
      if (first) {
        first = false;
        return new Promise((resolve) => {
          finish = resolve;
        });
      }
      return Promise.resolve(reply);
    }
    return Promise.resolve({
      v: 1,
      id: 'mode',
      t: 'mode.changed',
      payload: { mode: message.t === 'mode:edit' ? 'edit' : 'play', ok: true },
    });
  };
  const api = createLiveEditBridge({
    ready: () => liveReady().payload as ReadyPayload,
    role: () => 'owner',
    nextId: () => 'request',
    request,
    loadScene: async () => {},
    fatal: vi.fn(),
  });
  await api.changeMode('edit');
  const updates = Array.from({ length: 33 }, (_, rev) => api.applyDesign({ rev, doc: {}, patches: [] }));
  await expect(api.applyDesign({ rev: 33, doc: {}, patches: [] })).rejects.toThrow('Too many');
  finish({ v: 1, id: 'design', t: 'design.applied', payload: { rev: 0, result: 'live' } });
  await Promise.all(updates);
  await expect(api.changeMode('play')).rejects.toThrow('not confirmed');
  await api.applyDesign({ rev: 34, doc: {}, patches: [] });
  await expect(api.changeMode('play')).resolves.toBeUndefined();
});

it('keeps the game frame after an edit exceeds the transport size limit', async () => {
  const fatal = vi.fn();
  const api = createLiveEditBridge({
    ready: () => liveReady().payload as ReadyPayload,
    role: () => 'owner',
    nextId: () => 'request',
    request: async (message) => {
      if (message.t === 'scene.apply') throw new BridgeError('too_large');
      return { v: 1, id: 'mode', t: 'mode.changed', payload: { mode: 'edit', ok: true } };
    },
    loadScene: async () => {
      throw new BridgeError('too_large');
    },
    fatal,
  });
  await api.changeMode('edit');
  await expect(api.loadScene({ rev: 1, doc: scene })).rejects.toThrow('too_large');
  await expect(api.applyScene(scene)).rejects.toThrow('too_large');
  expect(fatal).not.toHaveBeenCalled();
  await expect(api.changeMode('play')).rejects.toThrow('not confirmed');
});

it.each(['live', 'restart-scene'] as const)('returns the acknowledged %s design result', async (result) => {
  const response = { v: 1, id: 'ack', t: 'design.applied', payload: { rev: 3, result } };
  const test = harness(() => 'owner', {}, false, response);
  test.inbound(liveReady());
  await test.bridge.whenReady;
  await test.bridge.liveEdit.changeMode('edit');
  await expect(test.bridge.liveEdit.applyDesign({ rev: 3, doc: {}, patches: [] })).resolves.toBe(result);
  test.bridge.close();
});

it('rejects a mismatched design revision and a negative mode acknowledgement', async () => {
  const badDesign = harness(() => 'owner', {}, false, {
    v: 1,
    id: 'ack',
    t: 'design.applied',
    payload: { rev: 4, result: 'live' },
  });
  badDesign.inbound(liveReady());
  await badDesign.bridge.whenReady;
  await badDesign.bridge.liveEdit.changeMode('edit');
  await expect(badDesign.bridge.liveEdit.applyDesign({ rev: 3, doc: {}, patches: [] })).rejects.toThrow();
  badDesign.bridge.close();
  const onFatal = vi.fn();
  const badMode = harness(() => 'owner', { onFatal }, false, {
    v: 1,
    id: 'ack',
    t: 'mode.changed',
    payload: { mode: 'edit', ok: false },
  });
  badMode.inbound(liveReady());
  await badMode.bridge.whenReady;
  await expect(badMode.bridge.liveEdit.changeMode('edit')).rejects.toThrow();
  expect(onFatal).not.toHaveBeenCalled();
  expect(badMode.close).not.toHaveBeenCalled();
  badMode.bridge.close();
});

it('closes the frame when a mode request times out and ignores a late acknowledgement', async () => {
  const onFatal = vi.fn();
  const test = harness(() => 'owner', { onFatal }, false, new BridgeError('timeout'));
  const changed = vi.fn();
  test.bridge.on('mode.changed', changed);
  test.inbound(liveReady());
  await test.bridge.whenReady;
  await expect(test.bridge.liveEdit.changeMode('edit')).rejects.toThrow('timeout');
  expect(test.close).toHaveBeenCalledOnce();
  expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'live_edit_unconfirmed' }));
  test.inbound({ v: 1, id: 'late', t: 'mode.changed', payload: { mode: 'edit', ok: true } });
  expect(changed).not.toHaveBeenCalled();
});

/* A build from before would take the room for the next scene of its pool, and a player must not reach it at all. */
it('asks for the place and changes it only where the build has it and the person may edit', async () => {
  const open = async (role: 'owner' | 'watcher', editor: string[]) => {
    const test = harness(() => role);
    const frame = liveEditFrameControls(test.bridge, vi.fn(), vi.fn());
    const message = liveReady();
    (message.payload as { editor: string[] }).editor = editor;
    test.inbound(message);
    await test.bridge.whenReady;
    return { ...test, frame };
  };
  const older = await open('owner', ['live']);
  await older.frame.changeLiveMode('edit');
  expect(older.frame.sceneHere()).toBeUndefined();
  await expect(older.frame.applyScene(scene, 'room-1')).rejects.toThrow('no place');
  expect(older.requests.map(({ t }) => t)).toEqual(['mode:edit']);

  const watcher = await open('watcher', ['live', 'scene.here']);
  await expect(watcher.frame.sceneHere()).rejects.toThrow('forbidden');
  expect(watcher.requests).toEqual([]);

  const owner = await open('owner', ['live', 'scene.here']);
  await owner.frame.changeLiveMode('edit');
  await owner.frame.applyScene(scene, 'room-1');
  expect(owner.requests.at(-1)).toMatchObject({ t: 'scene.apply', payload: { doc: scene, here: 'room-1' } });
  for (const { bridge } of [older, watcher, owner]) bridge.close();
});
