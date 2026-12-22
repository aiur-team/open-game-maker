import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneHead } from '@ogm/contracts/browser';
import { OWNED_DATA_PLAY } from '@ogm/contracts/owned-data';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { canApply, type HostBridgeOptions } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';

const liveHandshakes = join(process.cwd(), '../contracts/fixtures/live-builds/bridge');

afterEach(() => vi.useRealTimers());

it('replies to a startup text-entry request immediately and resumes waiting for ready', () => {
  vi.useFakeTimers();
  const onTextEntry = vi.fn<NonNullable<HostBridgeOptions['onTextEntry']>>();
  const onFatal = vi.fn();
  const { bridge, inbound, sent } = harness(() => 'owner', { onTextEntry, onFatal, readyTimeoutMs: 10 });
  const pause = vi.fn();
  bridge.on('host.pause', pause);
  const request = { v: 1, id: 'name', t: 'host.textEntry.open', payload: { kind: 'name', maxLength: 12 } };
  inbound(request);
  expect(onTextEntry).toHaveBeenCalledWith({ kind: 'name', maxLength: 12 }, expect.any(Function));
  inbound({ v: 1, id: 'pause-during-entry', t: 'host.pause', payload: {} });
  expect(pause).not.toHaveBeenCalled();

  vi.advanceTimersByTime(60_000);
  expect(onFatal).not.toHaveBeenCalled();
  inbound(request);
  expect(onTextEntry).toHaveBeenCalledOnce();
  onTextEntry.mock.calls[0]![1]('KEV');
  inbound(request);
  expect(onTextEntry).toHaveBeenCalledOnce();
  const replies = sent.filter((envelope) => envelope.t === 'host.textEntry.result');
  const result = expect.objectContaining({ replyTo: 'name', payload: { value: 'KEV' } });
  expect(replies).toEqual([result, result]);
  inbound({ v: 1, id: 'pause-after-entry', t: 'host.pause', payload: {} });
  expect(pause).toHaveBeenCalledOnce();

  vi.advanceTimersByTime(10);
  expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
  bridge.close();
});

describe('HostBridge', () => {
  it('returns scene requests while the game is still mounting', () => {
    const { bridge, sent } = harness(() => 'owner');
    const id = bridge.sendTracked('scenes.result', { requestId: 'scene-1', ok: true, kind: 'list', scenes: [] });
    expect(id).toEqual(expect.any(String));
    expect(sent).toEqual([
      expect.objectContaining({
        id,
        t: 'scenes.result',
        payload: { requestId: 'scene-1', ok: true, kind: 'list', scenes: [] },
      }),
    ]);
    bridge.close();
  });

  it.each([false, true])(
    'drops reserved Start and keeps valid pad bindings with private play %s',
    async (ownedData) => {
      const { bridge, inbound, validator } = harness(() => 'owner', { ownedData });
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const portable = {
        standard: 1,
        targets: ['web'],
        requires: [],
        render: { default: { api: 'canvas2d', fit: 'responsive' } },
        pad: { jump: 'select', pause: 'start' },
      };
      try {
        const message = validator(ready('valid', portable));
        expect(message).not.toBeNull();
        expect(error).not.toHaveBeenCalled();
        inbound(message);
        const { manifest } = await bridge.whenReady;
        expect(manifest.portable).toHaveProperty('pad', { jump: 'select' });
        inbound(validator(ready('duplicate', portable)));
        expect(error).toHaveBeenCalledExactlyOnceWith(
          ownedData
            ? 'Ignoring portable.pad actions bound to reserved start'
            : 'Ignoring portable.pad actions ["pause"] bound to reserved start',
        );
      } finally {
        bridge.close();
        error.mockRestore();
      }
    },
  );

  it.each([{ pad: { jump: 'unknown', pause: 'start' } }, { pad: { jump: 'select', '': 'start' } }, { standard: 2 }])(
    'keeps READY compatible when the portable block with Start is unsupported (%o)',
    async (override) => {
      const { bridge, inbound, validator } = harness(() => 'owner');
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const portable = {
        standard: 1,
        targets: ['web'],
        requires: [],
        render: { default: { api: 'canvas2d', fit: 'responsive' } },
        pad: { jump: 'select', pause: 'start' },
        ...override,
      };
      try {
        const message = validator(ready('unsupported', portable));
        expect(message).not.toBeNull();
        inbound(message);
        expect((await bridge.whenReady).manifest.portable).toBeUndefined();
        expect(error).not.toHaveBeenCalled();
      } finally {
        bridge.close();
        error.mockRestore();
      }
    },
  );

  it('correlates design acknowledgments with the sent update', async () => {
    const test = harness(() => 'owner');
    const applied = vi.fn();
    test.bridge.on('design.applied', applied);
    test.inbound(ready());
    await test.bridge.whenReady;
    const id = test.bridge.sendTracked('design.apply', { rev: 3, doc: {}, patches: [] });
    expect(id).toBe(test.sent[0]?.id);
    test.inbound({
      v: 1,
      id: 'reply',
      replyTo: id,
      t: 'design.applied',
      payload: { rev: 3, result: 'live' },
    });
    expect(applied).toHaveBeenCalledWith({ rev: 3, result: 'live' }, id);
    test.bridge.close();
  });

  it('allows mutations only for owner and editor roles', () => {
    expect(canApply('owner')).toBe(true);
    expect(canApply('editor')).toBe(true);
    expect(canApply('player')).toBe(false);
    expect(canApply('watcher')).toBe(false);
  });

  it('blocks design.apply for a watcher and sends it for an owner', async () => {
    const watcherError = vi.fn();
    const watcher = harness(() => 'watcher');
    watcher.bridge.onError(watcherError);
    watcher.inbound(ready());
    await watcher.bridge.whenReady;
    watcher.bridge.send('design.apply', { rev: 1, doc: {}, patches: [] });
    expect(watcher.sent).toHaveLength(0);
    expect(watcherError).toHaveBeenCalledWith(expect.objectContaining({ code: 'forbidden' }));
    watcher.bridge.close();

    const owner = harness(() => 'owner');
    owner.inbound(ready());
    await owner.bridge.whenReady;
    owner.bridge.send('design.apply', { rev: 1, doc: {}, patches: [] });
    expect(owner.sent).toEqual([expect.objectContaining({ v: 1, t: 'design.apply' })]);
    owner.bridge.close();
  });

  it('restricts editor actions to editors', async () => {
    const watcher = harness(() => 'watcher');
    watcher.inbound(ready());
    await watcher.bridge.whenReady;
    expect(watcher.bridge.send('editor.action', { id: 'enemy.clear' })).toBe(false);
    expect(watcher.sent).toHaveLength(0);
    watcher.bridge.close();
    const editor = harness(() => 'editor');
    editor.inbound(ready());
    await editor.bridge.whenReady;
    expect(editor.bridge.send('editor.action', { id: 'enemy.clear' })).toBe(true);
    expect(editor.sent).toEqual([expect.objectContaining({ t: 'editor.action' })]);
    editor.bridge.close();
  });

  it('drops an action queued before a role is revoked', async () => {
    let role: 'editor' | 'watcher' = 'editor';
    const test = harness(() => role);
    test.bridge.send('editor.action', { id: 'enemy.clear' });
    role = 'watcher';
    test.inbound(ready());
    await test.bridge.whenReady;
    expect(test.sent).toHaveLength(0);
    test.bridge.close();
  });

  it('restricts arena updates to editors', async () => {
    const update = { phase: 'play' as const, layout: [] };
    const watcher = harness(() => 'watcher');
    watcher.inbound(ready());
    await watcher.bridge.whenReady;
    expect(watcher.bridge.send('editor.arena', update)).toBe(false);
    expect(watcher.sent).toHaveLength(0);
    watcher.bridge.close();

    const editor = harness(() => 'editor');
    editor.inbound(ready());
    await editor.bridge.whenReady;
    expect(editor.bridge.send('editor.arena', update)).toBe(true);
    expect(editor.sent).toEqual([expect.objectContaining({ t: 'editor.arena', payload: update })]);
    editor.bridge.close();
  });

  it('drops an arena update queued before a role is revoked', async () => {
    let role: 'editor' | 'watcher' = 'editor';
    const test = harness(() => role);
    expect(test.bridge.send('editor.arena', { phase: 'edit', layout: [] })).toBe(true);
    role = 'watcher';
    test.inbound(ready());
    await test.bridge.whenReady;
    expect(test.sent).toHaveLength(0);
    test.bridge.close();
  });

  // HD-2D edits change the scene the way a design edit does: a room watcher must not relight it for everyone.
  it('blocks hd2d.apply for a watcher and sends it for an editor', async () => {
    const watcherError = vi.fn();
    const watcher = harness(() => 'watcher');
    watcher.bridge.onError(watcherError);
    watcher.inbound(ready());
    await watcher.bridge.whenReady;
    watcher.bridge.send('hd2d.apply', { doc: {} });
    expect(watcher.sent).toHaveLength(0);
    expect(watcherError).toHaveBeenCalledWith(expect.objectContaining({ code: 'forbidden' }));
    watcher.bridge.close();

    const editor = harness(() => 'editor');
    editor.inbound(ready());
    await editor.bridge.whenReady;
    editor.bridge.send('hd2d.apply', { doc: {}, weather: 'rain' });
    expect(editor.sent).toEqual([expect.objectContaining({ t: 'hd2d.apply', payload: { doc: {}, weather: 'rain' } })]);
    editor.bridge.close();
  });

  // Camera is presence, not design: a room watcher must be able to drive its own Follow/Free camera.
  it('sends editor.camera for a watcher and rejects an invalid mode', async () => {
    const error = vi.fn();
    const watcher = harness(() => 'watcher');
    watcher.bridge.onError(error);
    watcher.inbound(ready());
    await watcher.bridge.whenReady;
    watcher.bridge.send('editor.camera', { mode: 'free' });
    watcher.bridge.send('editor.camera', { mode: 'follow', target: 'player_0' });
    expect(watcher.sent).toEqual([
      expect.objectContaining({ t: 'editor.camera', payload: { mode: 'free' } }),
      expect.objectContaining({ t: 'editor.camera', payload: { mode: 'follow', target: 'player_0' } }),
    ]);
    expect(() => watcher.bridge.send('editor.camera', { mode: 'orbit' } as never)).toThrow(
      'invalid editor.camera payload',
    );
    expect(watcher.sent).toHaveLength(2);
    expect(error).not.toHaveBeenCalledWith(expect.objectContaining({ code: 'forbidden' }));
    watcher.bridge.close();
  });

  it('drops unknown and malformed inbound messages through the contract validator', () => {
    const { bridge, validator, stats } = harness(() => 'owner');
    for (const value of [
      { v: 1, id: 'x', t: 'nope', payload: {} },
      { v: 1, id: 'x', t: 'ready', payload: { protocol: 'wrong' } },
    ]) {
      if (validator(value) === null) stats.dropped.invalid += 1;
    }
    expect(bridge.dropped).toBe(2);
    bridge.close();
  });

  it('resolves correlated test requests to their value', async () => {
    const { bridge, inbound } = harness(() => 'owner');
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.request('test.renderInfo', {})).resolves.toEqual({ rendered: true });
    bridge.close();
  });

  it('requests an optional still from the game without failing when the SDK cannot answer', async () => {
    const { bridge, inbound, requests } = harness(() => 'owner');
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.captureStill(5_000)).resolves.toEqual({ image: 'data:image/webp;base64,YWJj' });
    expect(requests.at(-1)).toMatchObject({ t: 'capture.still', payload: { offsetMs: 5_000 } });
    bridge.close();
  });

  it('asks only a build that keeps the fourth still for it', async () => {
    const earlier = harness(() => 'owner');
    const message = ready();
    earlier.inbound({ ...message, payload: { ...(message.payload as object), reportCaptureAsync: true } });
    await earlier.bridge.whenReady;
    // It would never answer, and the report would wait out the 55 s capture timeout.
    await expect(earlier.bridge.captureStill(15_000)).resolves.toBeUndefined();
    expect(earlier.requests).toHaveLength(0);
    await expect(earlier.bridge.captureStill(10_000)).resolves.toBeDefined();
    earlier.bridge.close();

    const current = harness(() => 'owner');
    current.inbound({ ...message, payload: { ...(message.payload as object), reportStillMaxMs: 15_000 } });
    await current.bridge.whenReady;
    await expect(current.bridge.captureStill(15_000)).resolves.toBeDefined();
    expect(current.requests.at(-1)).toMatchObject({ t: 'capture.still', payload: { offsetMs: 15_000 } });
    current.bridge.close();
  });

  it('uses a short timeout for legacy games and allows advertised asynchronous captures to finish', async () => {
    const legacy = harness(() => 'owner');
    legacy.inbound(ready());
    await legacy.bridge.whenReady;
    await legacy.bridge.captureStill(0);
    expect(legacy.requestTimeouts.at(-1)).toBe(500);
    legacy.bridge.close();

    const modern = harness(() => 'owner');
    const message = ready();
    modern.inbound({ ...message, payload: { ...(message.payload as object), reportCaptureAsync: true } });
    await modern.bridge.whenReady;
    await modern.bridge.captureStill(0);
    expect(modern.requestTimeouts.at(-1)).toBe(55_000);
    modern.bridge.close();
  });

  it('returns no still for an unready bridge or a missing game response', async () => {
    const unready = harness(() => 'owner');
    await expect(unready.bridge.captureStill(0)).resolves.toBeUndefined();
    unready.bridge.close();

    const unavailable = harness(() => 'owner', {}, true);
    unavailable.inbound(ready());
    await unavailable.bridge.whenReady;
    await expect(unavailable.bridge.captureStill(5_000)).resolves.toBeUndefined();
    unavailable.bridge.close();
  });

  it('rejects malformed and oversized still replies', async () => {
    for (const response of [
      { v: 1, id: 'capture-invalid', t: 'capture.unknown', payload: {} },
      {
        v: 1,
        id: 'capture-oversized',
        t: 'capture.frame',
        payload: { image: `data:image/webp;base64,${'a'.repeat(3_145_729)}` },
      },
    ]) {
      const { bridge, inbound } = harness(() => 'owner', {}, false, response);
      inbound(ready());
      await bridge.whenReady;
      await expect(bridge.captureStill(0)).resolves.toBeUndefined();
      bridge.close();
    }
  });

  it('accepts a report frame larger than a save thumbnail', async () => {
    const image = `data:image/webp;base64,${'a'.repeat(65_536)}`;
    const { bridge, inbound } = harness(() => 'owner', {}, false, {
      v: 1,
      id: 'capture-large',
      t: 'capture.frame',
      payload: { image },
    });
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.captureStill(0)).resolves.toEqual({ image });
    bridge.close();
  });

  it('preserves the fallback marker on a captured report frame', async () => {
    const { bridge, inbound } = harness(() => 'owner', {}, false, {
      v: 1,
      id: 'capture-fallback',
      t: 'capture.frame',
      payload: { image: 'data:image/webp;base64,YWJj', fallback: true },
    });
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.captureStill(0)).resolves.toEqual({ image: 'data:image/webp;base64,YWJj', fallback: true });
    bridge.close();
  });

  it('returns the state confirmed by a correlated save restore', async () => {
    const { bridge, inbound, requests } = harness(() => 'owner');
    inbound(ready());
    await bridge.whenReady;
    const save = { saveSchemaVersion: 1, data: { checkpoint: 2 } };
    await expect(bridge.restoreSave(save)).resolves.toEqual(save);
    expect(requests.at(-1)).toMatchObject({ t: 'save.restore', payload: save });
    bridge.close();
  });

  it('reports a failed asynchronous hydration to the host as well as rejecting the request', async () => {
    const failure = { code: 'save_restore_failed', message: 'Native restore failed' };
    const { bridge, inbound } = harness(() => 'owner', {}, false, undefined, {
      v: 1,
      id: 'failure',
      t: 'error',
      payload: failure,
    });
    const listener = vi.fn();
    bridge.onError(listener);
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.restoreSave({ saveSchemaVersion: 1, data: {} })).rejects.toThrow('Native restore failed');
    expect(listener).toHaveBeenCalledWith(failure);
    bridge.close();
  });

  it('requests a screenshot from the running game', async () => {
    const { bridge, inbound, requests } = harness(() => 'player');
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.captureReport()).resolves.toBe('data:image/webp;base64,UklGRg==');
    expect(requests.at(-1)).toMatchObject({ t: 'report.capture', payload: {} });
    bridge.close();
  });

  it.each([undefined, { forAutoSave: true }])(
    'passes the capture purpose when the host requests it (%j)',
    async (payload) => {
      const { bridge, inbound, requests } = harness(() => 'player', {}, false, {
        v: 1,
        id: 'capture-1',
        t: 'save.captured',
        payload: { save: { saveSchemaVersion: 2, data: { room: 4 } }, autoSaveReady: true },
      });
      inbound(ready());
      await bridge.whenReady;
      await expect(bridge.captureSave(payload)).resolves.toEqual({ saveSchemaVersion: 2, data: { room: 4 } });
      expect(requests.at(-1)).toMatchObject({ t: 'save.capture' });
      expect(requests.at(-1)?.payload).toEqual(payload ?? {});
      bridge.close();
    },
  );

  it('keeps legacy snapshot capture available without treating it as a safe Auto save', async () => {
    const { bridge, inbound, requests } = harness(() => 'player');
    inbound(ready());
    await bridge.whenReady;
    try {
      await expect(bridge.captureSave()).resolves.toEqual({ saveSchemaVersion: 2, data: { room: 4 } });
      expect(requests.at(-1)).toMatchObject({ t: 'save.capture', payload: {} });
      await expect(bridge.captureSave({ forAutoSave: true })).rejects.toThrow('does not support manual Auto saves');
    } finally {
      bridge.close();
    }
  });

  it('keeps private play restrictions when called through the low-level bridge', async () => {
    const { bridge, inbound, requests, sent, sentHello } = harness(() => 'owner', { ownedData: true });
    expect(sentHello.payload).toMatchObject({ capabilities: [OWNED_DATA_PLAY] });
    expect(bridge.send('report.capture', {})).toBe(false);
    expect(bridge.send('mode.set', { mode: 'edit' })).toBe(false);
    inbound(ready());
    await bridge.whenReady;

    await expect(bridge.captureReport()).resolves.toBeUndefined();
    await expect(bridge.captureStill(0)).resolves.toBeUndefined();
    await expect(bridge.request('test.renderGameToText', {})).rejects.toThrow();
    expect(bridge.sendTracked('report.capture', {})).toBeUndefined();
    expect(bridge.send('report.capture', {})).toBe(false);
    expect(bridge.send('capture.still', { offsetMs: 0 })).toBe(false);
    expect(bridge.send('mode.set', { mode: 'edit' })).toBe(false);
    expect(bridge.send('net.room.detached', {})).toBe(false);
    expect(requests).toHaveLength(0);
    expect(sent).toHaveLength(0);

    await expect(bridge.captureSave()).resolves.toEqual({ saveSchemaVersion: 2, data: { room: 4 } });
    bridge.close();
  });

  it('uses a generic error for correlated private save failures', async () => {
    const { bridge, inbound } = harness(() => 'player', { ownedData: true }, false, {
      v: 1,
      id: 'error-1',
      t: 'error',
      payload: { code: 'save_unavailable', message: 'synthetic game error detail' },
    });
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.captureSave()).rejects.toThrow('The game could not communicate with the app.');
    bridge.close();
  });

  it('fails private startup safely while a text-entry request is open', async () => {
    const onTextEntry = vi.fn();
    const onFatal = vi.fn();
    const { bridge, inbound } = harness(() => 'player', { ownedData: true, onTextEntry, onFatal });
    const onError = vi.fn();
    bridge.onError(onError);
    try {
      inbound({ v: 1, id: 'name', t: 'host.textEntry.open', payload: { kind: 'name', maxLength: 12 } });
      expect(onTextEntry).toHaveBeenCalledOnce();
      inbound({
        v: 1,
        id: 'error-1',
        t: 'error',
        payload: { code: 'boot_failed', message: 'synthetic game error detail' },
      });

      const failure = { code: 'owned-data-frame', message: 'The game could not communicate with the app.' };
      expect(onFatal).toHaveBeenCalledExactlyOnceWith(failure);
      expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
      await expect(bridge.whenReady).rejects.toThrow('closed');
    } finally {
      bridge.close();
    }
  });

  it.each([false, true])('filters saved thumbnails only in private play (%s)', async (ownedData) => {
    const save = { saveSchemaVersion: 2, data: { room: 4 }, thumbnail: 'data:image/webp;base64,YWJj' };
    const { bridge, inbound } = harness(() => 'player', { ownedData }, false, {
      v: 1,
      id: 'capture',
      t: 'save.captured',
      payload: { save, autoSaveReady: true },
    });
    inbound(ready());
    await bridge.whenReady;
    const onSave = vi.fn();
    const onCapture = vi.fn();
    bridge.on('save.write', onSave);
    bridge.on('save.captured', onCapture);
    inbound({ v: 1, id: 'write', t: 'save.write', payload: { ...save, reason: 'checkpoint' } });
    inbound({ v: 1, id: 'captured', replyTo: 'capture-request', t: 'save.captured', payload: { save } });

    const expected = ownedData ? { saveSchemaVersion: 2, data: { room: 4 } } : save;
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expected, reason: 'checkpoint' });
    expect(onCapture).toHaveBeenCalledExactlyOnceWith({ save: expected }, 'capture-request');
    await expect(bridge.captureSave()).resolves.toEqual(expected);
    await expect(bridge.captureSave({ forAutoSave: true })).resolves.toEqual(expected);
    bridge.close();
  });

  it("rejects a snapshot with the game's reason when it cannot save now", async () => {
    const { bridge, inbound } = harness(() => 'player', {}, false, {
      v: 1,
      id: 'error-1',
      t: 'error',
      payload: { code: 'save_unavailable', message: 'the game cannot save at this moment' },
    });
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.captureSave()).rejects.toThrow('the game cannot save at this moment');
    bridge.close();
  });

  it('projects editor coordinates through a correlated game response', async () => {
    const { bridge, inbound, requests } = harness(() => 'owner');
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.project(0.25, 0.75, 'scenery:tree')).resolves.toEqual([2, 0, -1]);
    expect(requests.at(-1)).toMatchObject({
      t: 'editor.project',
      payload: { x: 0.25, y: 0.75, prefab: 'scenery:tree' },
    });
    bridge.close();
  });

  it('picks editor targets through a correlated game response', async () => {
    const { bridge, inbound } = harness(() => 'owner');
    inbound(ready());
    await bridge.whenReady;
    await expect(bridge.pick(0.25, 0.75)).resolves.toEqual([{ kind: 'entity', id: 'tree' }]);
    bridge.close();
  });

  it('loads the saved head only when an editor and a capable build are ready', async () => {
    const head: SceneHead = {
      rev: 3,
      doc: {
        schemaVersion: 1,
        game: 'host-test',
        scene: 'hall',
        packAdapter: 'test',
        layers: {},
        objects: {},
        hd2d: {},
      },
    };
    let role: 'editor' | 'player' = 'editor';
    const { bridge, inbound, requests } = harness(() => role);
    const legacy = harness(() => 'editor');
    try {
      await expect(bridge.loadScene(head)).rejects.toThrow('not_ready');
      legacy.inbound(ready());
      await expect(legacy.bridge.loadScene(head)).rejects.toThrow('This build cannot load saved scenes');
      expect(legacy.requests).toEqual([]);

      const message = ready();
      inbound({ ...message, payload: { ...(message.payload as object), sceneLoading: true } });
      await expect(bridge.loadScene(head)).resolves.toBeUndefined();
      role = 'player';
      await expect(bridge.loadScene(head)).rejects.toThrow('not allowed');
      expect(bridge.send('editor.scene.load', head)).toBe(false);
      expect(requests).toEqual([expect.objectContaining({ t: 'editor.scene.load', payload: head })]);
    } finally {
      bridge.close();
      legacy.bridge.close();
    }
  });

  it('dispatches ready only once', async () => {
    const { bridge, inbound } = harness(() => 'owner');
    const onReady = vi.fn();
    bridge.on('ready', onReady);
    inbound(ready('first'));
    await bridge.whenReady;
    inbound(ready('second'));
    expect(onReady).toHaveBeenCalledTimes(1);
    bridge.close();
  });

  it('reports a protocol mismatch without accepting ready', () => {
    const { bridge, close, inbound } = harness(() => 'owner');
    const onError = vi.fn();
    bridge.onError(onError);
    const message = ready();
    inbound({ ...message, payload: { ...(message.payload as object), protocol: 2 } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'protocol-mismatch' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('fails a frame that does not become ready before its deadline', async () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge, close } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal });
    vi.advanceTimersByTime(11);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
    await expect(bridge.whenReady).rejects.toMatchObject({ code: 'closed' });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    { code: 'runtime-unsupported', ownedData: false },
    { code: 'runtime-out-of-memory', ownedData: false },
    { code: 'runtime-unsupported', ownedData: true },
    { code: 'runtime-out-of-memory', ownedData: true },
  ])('disposes a frame after $code (private play: $ownedData)', async ({ code, ownedData }) => {
    const onFatal = vi.fn();
    const { bridge, close, inbound } = harness(() => 'owner', { onFatal, ownedData });
    const onError = vi.fn();
    bridge.onError(onError);
    const failure = { code, message: 'runtime failure detail' };
    inbound({ v: 1, id: 'runtime-failure', t: 'error', payload: failure });
    const reported = ownedData
      ? { code: 'owned-data-frame', message: 'The game could not communicate with the app.' }
      : failure;
    expect(onError).toHaveBeenCalledExactlyOnceWith(reported);
    expect(onFatal).toHaveBeenCalledExactlyOnceWith(reported);
    expect(close).toHaveBeenCalledOnce();
    await expect(bridge.whenReady).rejects.toMatchObject({ code: 'closed' });
  });

  it('keeps waiting while the game reports startup download progress, then fails once it goes silent', () => {
    // A phone on a slow link spends longer than the deadline downloading startup assets; that is not a dead frame.
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { inbound } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal });
    for (let loaded = 1; loaded <= 5; loaded += 1) {
      vi.advanceTimersByTime(8);
      inbound({
        v: 1,
        id: `p${loaded}`,
        t: 'load.progress',
        payload: { phase: 'ready', loaded, total: 9, cachedBytes: 0 },
      });
    }
    expect(onFatal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(11);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
  });

  it('extends the authenticated boot idle timer on asset progress but enforces the absolute deadline', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge, inbound } = harness(() => 'owner', {
      readyTimeoutMs: 30_000,
      authenticatedBoot: true,
      monitorIntervalMs: 0,
      onFatal,
    });
    for (let index = 0; index < 14; index += 1) {
      vi.advanceTimersByTime(20_000);
      bridge.noteAuthenticatedBootProgress();
      expect(onFatal).not.toHaveBeenCalled();
    }
    vi.advanceTimersByTime(19_999);
    bridge.noteAuthenticatedBootProgress();
    inbound({
      v: 1,
      id: 'sdk-progress',
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 1, total: 2, cachedBytes: 0 },
    });
    expect(onFatal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
  });

  it('allows a slow authenticated bootstrap navigation before asset progress begins', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge } = harness(() => 'owner', { authenticatedBoot: true, monitorIntervalMs: 0, onFatal });
    vi.advanceTimersByTime(60_000);
    expect(onFatal).not.toHaveBeenCalled();
    bridge.noteAuthenticatedBootProgress();
    vi.advanceTimersByTime(30_000);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
  });

  it('does not extend legacy startup when authenticated progress is reported', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal });
    vi.advanceTimersByTime(8);
    bridge.noteAuthenticatedBootProgress();
    vi.advanceTimersByTime(2);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
  });

  it('fails authenticated startup after asset progress stops', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge } = harness(() => 'owner', { readyTimeoutMs: 10, authenticatedBoot: true, onFatal });
    vi.advanceTimersByTime(8);
    bridge.noteAuthenticatedBootProgress();
    vi.advanceTimersByTime(9);
    expect(onFatal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
  });

  it('keeps waiting while scene reads complete during startup, including unavailable scenes', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const onSceneStartupProgress = vi.fn();
    const { bridge, inbound } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal, onSceneStartupProgress });
    for (let index = 1; index <= 5; index++) {
      vi.advanceTimersByTime(8);
      bridge.send('scenes.result', { requestId: `scene-${index}`, ok: false });
    }
    expect(onFatal).not.toHaveBeenCalled();
    inbound(ready());
    bridge.send('scenes.result', { requestId: 'scene-after-ready', ok: false });
    vi.advanceTimersByTime(20);
    expect(onFatal).not.toHaveBeenCalled();
    expect(onSceneStartupProgress).toHaveBeenCalledTimes(5);
    bridge.close();
  });

  it('still times out when startup repeatedly retries an unavailable scene', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const onSceneStartupProgress = vi.fn();
    const { bridge } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal, onSceneStartupProgress });
    for (let index = 0; index < 1008; index++) {
      vi.advanceTimersByTime(1);
      bridge.send('scenes.result', { requestId: `scene-${index}`, ok: false });
    }
    vi.advanceTimersByTime(5);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
    expect(onSceneStartupProgress).toHaveBeenCalledTimes(1_000);
    bridge.close();
  });

  it.each(['success', 'mixed', 'repeated-read'] as const)('bounds repeated %s scene results during startup', (kind) => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    let now = 0;
    const { bridge } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal, now: () => now });
    for (let index = 0; index <= 14; index++) {
      now = index * 10_000;
      vi.advanceTimersByTime(8);
      if (onFatal.mock.calls.length > 0) break;
      bridge.send(
        'scenes.result',
        kind === 'mixed' && index % 2 === 0
          ? { requestId: `scene-${index}`, ok: false }
          : kind === 'repeated-read'
            ? {
                requestId: `scene-${index}`,
                ok: true,
                kind: 'read',
                head: {
                  rev: 1,
                  doc: {
                    schemaVersion: 1,
                    game: 'game',
                    scene: 'room',
                    packAdapter: 'models-3d',
                    layers: {},
                    objects: {},
                    hd2d: {},
                  },
                },
              }
            : { requestId: `scene-${index}`, ok: true, kind: 'list', scenes: [] },
      );
    }
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
    bridge.close();
  });

  it('allows a large pool to keep making progress beyond two minutes', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    let now = 0;
    const { bridge, inbound } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal, now: () => now });
    for (let index = 0; index < 20; index++) {
      now = index * 10_000;
      vi.advanceTimersByTime(8);
      bridge.send('scenes.result', {
        requestId: `scene-${index}`,
        ok: true,
        kind: 'read',
        head: {
          rev: 1,
          doc: {
            schemaVersion: 1,
            game: 'game',
            scene: `scene-${index}`,
            packAdapter: 'models-3d',
            layers: {},
            objects: {},
            hd2d: {},
          },
        },
      });
    }
    expect(onFatal).not.toHaveBeenCalled();
    inbound(ready());
    bridge.close();
  });

  it('lets a finite batch of unavailable scenes finish before startup fallback', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge, inbound } = harness(() => 'owner', { readyTimeoutMs: 30, onFatal });
    for (let index = 0; index < 48; index++) {
      vi.advanceTimersByTime(8);
      bridge.send('scenes.result', { requestId: `scene-${index}`, ok: false });
    }
    expect(onFatal).not.toHaveBeenCalled();
    inbound(ready());
    bridge.close();
  });

  it('times out sustained slow scene failures even before the failure count is exhausted', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge } = harness(() => 'owner', { readyTimeoutMs: 30_000, onFatal });
    for (let index = 0; index < 20; index++) {
      vi.advanceTimersByTime(8_000);
      bridge.send('scenes.result', { requestId: `scene-${index}`, ok: false });
    }
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'ready-timeout' }));
    bridge.close();
  });

  it('still disposes after an error callback throws', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { bridge, close } = harness(() => 'owner', { readyTimeoutMs: 10, onFatal });
    bridge.onError(() => {
      throw new Error('consumer failed');
    });

    expect(() => vi.advanceTimersByTime(11)).toThrow('consumer failed');
    expect(onFatal).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  /* The handshakes pinned game builds send (@ogm/contracts fixtures/live-builds, #2075) must still reach ready. */
  it.each(readdirSync(liveHandshakes))('completes the pinned $0 handshake', async (dir) => {
    const read = (file: string) => JSON.parse(readFileSync(join(liveHandshakes, dir, file), 'utf8'));
    const onFatal = vi.fn();
    const { bridge, inbound, validator } = harness(() => 'player', { onFatal });
    for (const message of [read('hello.json'), read('ready.json')]) {
      const valid = validator(message);
      expect(valid).not.toBeNull();
      inbound(valid);
    }
    await expect(bridge.whenReady).resolves.toMatchObject({ manifest: read('ready.json').payload.manifest });
    expect(onFatal).not.toHaveBeenCalled();
    bridge.close();
  });

  it('fails after ten transport-limit breaches in ten seconds', () => {
    vi.useFakeTimers();
    const onFatal = vi.fn();
    const { close, stats } = harness(() => 'owner', {
      monitorIntervalMs: 5,
      now: () => Date.now(),
      onFatal,
    });
    stats.dropped.invalid = 10;
    vi.advanceTimersByTime(5);
    expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'bridge-abuse' }));
    expect(close).toHaveBeenCalledOnce();
  });
});
