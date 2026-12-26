/* global performance, setTimeout, addEventListener, URL, location, document */
import { envelope, gameManifestSchema, gameToHostSchema, packImportedSave, unpackImportedSave } from '@ogm/contracts';
import { openHostBridge } from '../../../../iframe-bridge/src/host.js';
import { bindAssetFrame } from '../../../../host/src/asset-frame.js';
import { hostAudioOutput } from '../../../../host/src/audio-output.js';
import { z } from 'zod';
const schema = z.union([
  envelope('hello', z.looseObject({ protocol: z.number().int(), manifest: gameManifestSchema })),
  gameToHostSchema,
]);
let host,
  iframe,
  binding,
  audioOutput,
  audioContext,
  analyser,
  signals = [],
  incoming = [],
  sequence = 0,
  saveConfig;
const now = () => performance.timeOrigin + performance.now();
const wait = async (test, attempts = 400) => {
  for (let i = 0; i < attempts; i++) {
    const result = test();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Fixture timed out after ' + incoming.map((message) => message.t).join(','));
};
addEventListener('message', ({ data, source }) => {
  if (source !== iframe?.contentWindow || !data) return;
  if (data.type === 'ogm.asset.classics-ready') {
    audioOutput?.reconnect();
    iframe.contentWindow.postMessage({ type: 'ogm.asset.classics-ack', challenge: data.challenge }, '*');
  } else if (typeof data.kind === 'string') signals.push(data);
});

function startBroker(port) {
  port.onmessage = async ({ data }) => {
    if (typeof data?.path !== 'string' || typeof data.id !== 'string') return;
    const path = data.path.split('?')[0];
    const response = await fetch(`/assets/${path}`);
    if (!response.ok) return port.postMessage({ id: data.id, status: response.status });
    const body = await response.arrayBuffer();
    port.postMessage(
      {
        id: data.id,
        status: 200,
        nonce: `fixture-${data.id}`,
        body,
        headers: { 'x-ogm-asset-content-type': response.headers.get('content-type') ?? 'application/octet-stream' },
      },
      [body],
    );
  };
  port.start();
  return () => port.close();
}
const msg = (t, payload) => ({ v: 1, id: 'fixture-' + ++sequence, t, payload });
const request = (type, payload) => host.request(msg(type, payload));
const send = (type, payload) => host.send(msg(type, payload));
const writes = () => incoming.filter((value) => value.t === 'save.write');
async function decodeWrite(packet) {
  const decoded = await unpackImportedSave(packet.payload.data);
  return {
    format: decoded.saveSchemaVersion,
    slot: decoded.compatibility.namespace,
    bytes: [...decoded.files[0].bytes],
  };
}
const command = async (command, value) => {
  const id = ++sequence;
  iframe.contentWindow.postMessage({ kind: 'emscripten-fixture-command', id, command, value }, '*');
  return (await wait(() => signals.find((item) => item.kind === 'reply' && item.id === id))).value;
};
const flush = async () => {
  let response;
  try {
    response = await request('test.advanceTime', { ms: 20 });
  } catch (error) {
    throw new Error(`Fixture clock failed after ${JSON.stringify(incoming)}: ${String(error)}`);
  }
  if (response.t !== 'test.result') throw new Error('test.advanceTime failed');
};
globalThis.ogmEmscriptenFixtureHost = {
  async open(gameUrl, save, viewport, typedName) {
    saveConfig = save;
    const url = new URL(gameUrl);
    const origin = url.origin;
    url.searchParams.set('appOrigin', location.origin);
    url.searchParams.set('audioOutput', 'host');
    host?.close();
    binding?.dispose();
    audioOutput?.stop();
    if (audioContext && audioContext.state !== 'closed') await audioContext.close();
    iframe?.remove();
    signals = [];
    incoming = [];
    iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('allow', "autoplay *; fullscreen 'none'; gamepad *");
    iframe.name = `fixture-${++sequence}`;
    if (viewport) {
      iframe.width = String(viewport.w);
      iframe.height = String(viewport.h);
    }
    audioContext = new AudioContext();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    analyser.connect(audioContext.destination);
    await audioContext.resume();
    audioOutput = hostAudioOutput(iframe, { context: audioContext, destination: analyser });
    binding = bindAssetFrame(iframe, 'game', 'build', { startBroker });
    document.body.append(iframe);
    host = openHostBridge(iframe, {
      opaqueOrigin: true,
      gameOrigin: origin,
      validate: (value) => {
        const parsed = schema.safeParse(value);
        return parsed.success ? parsed.data : null;
      },
      onMessage: (value) => {
        incoming.push(value);
        if (value.t === 'save.write') signals.push({ kind: 'host-save', time: now() });
        if (value.t === 'host.pause') send('lifecycle.pause', {});
        // A player takes a moment to answer.
        if (value.t === 'host.textEntry.open')
          setTimeout(
            () => host.send({ ...msg('host.textEntry.result', { value: typedName }), replyTo: value.id }),
            1000,
          );
        if (value.t === 'load.frame') signals.push({ kind: 'complete', time: now() });
      },
      hello: msg('hello', {
        protocol: 1,
        capabilities: [
          'host.pause',
          'host.menuResume',
          'host.pointerControls.v1',
          'host.pointerTouch.v1',
          ...(typedName === undefined ? [] : ['host.textEntry']),
        ],
        mode: 'play',
        build: 'test',
        playerIndex: 0,
        startupHold: true,
      }),
    });
    if (!(await binding.ready)) throw new Error('Frame did not become ready for navigation');
    binding.arm();
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = url.href;
    form.target = iframe.name;
    form.addEventListener('formdata', (event) => event.formData.append('proof', binding.proof));
    document.body.append(form);
    form.submit();
    form.remove();
    if (!(await binding.connected)) throw new Error('Frame asset handshake failed');
    await host.ready;
    const ready = await wait(() => incoming.find((x) => x.t === 'ready'));
    if (!ready.payload.startupHold || !ready.payload.manifest.asyncSaves)
      throw new Error('Expected held binary-capable frame');
    if (viewport) send('viewport', viewport);
    await wait(() => incoming.find((x) => x.t === 'load.progress'));
  },
  async restore(sample) {
    const packed = await packImportedSave({
      saveSchemaVersion: sample.format,
      compatibility: saveConfig.compatibility,
      files: [{ path: `memfs/${saveConfig.memfs.files[0]}`, bytes: Uint8Array.from(sample.bytes) }],
    });
    const r = await request('save.restore', { saveSchemaVersion: sample.format, data: packed });
    if (r.t !== 'save.restored') return false;
    if (!(r.payload.save.data instanceof Uint8Array)) throw new Error('Expected binary restore acknowledgment');
    signals.push({ kind: 'restore', time: now() });
    return true;
  },
  async capture(options = {}) {
    const r = await request('save.capture', options);
    if (r.t !== 'save.captured' || !(r.payload.save.data instanceof Uint8Array))
      throw new Error('Expected binary capture: ' + JSON.stringify(r));
    const decoded = await unpackImportedSave(r.payload.save.data);
    return {
      format: decoded.saveSchemaVersion,
      slot: decoded.compatibility.namespace,
      bytes: [...decoded.files[0].bytes],
    };
  },
  async checkpoint() {
    const packet = await wait(() =>
      incoming.find((value) => value.t === 'save.write' && value.payload.reason === 'checkpoint'),
    );
    return decodeWrite(packet);
  },
  async pagehideSave() {
    await command('pagehide');
    const packet = await wait(() =>
      incoming.find((value) => value.t === 'save.write' && value.payload.reason === 'hidden'),
    );
    return decodeWrite(packet);
  },
  async closeSave(kind) {
    if (kind === 'message') send('lifecycle.dispose', {});
    else await command('dispose');
    const packet = await wait(() =>
      incoming.find((value) => value.t === 'save.write' && value.payload.reason === 'hidden'),
    );
    return decodeWrite(packet);
  },
  async suspendCloseSave() {
    const pending = request('lifecycle.suspend', { closing: true });
    send('lifecycle.resume', {});
    const result = await pending;
    if (result.t !== 'lifecycle.suspend.ack') throw new Error('Closing suspend was not acknowledged');
    const packet = await wait(() =>
      incoming.find((value) => value.t === 'save.write' && value.payload.reason === 'hidden'),
    );
    return decodeWrite(packet);
  },
  releaseStartup: async () => {
    send('lifecycle.resume', {});
    await flush();
  },
  input: async (held, hostPause = false, cancelPending = false, action = 'jump') => {
    send('input.frame', {
      playerIndex: 0,
      tick: ++sequence,
      source: 'gamepad',
      actions: { [action]: held, hostPause },
      cancelPending,
    });
    await flush();
  },
  touch: async (touches) => {
    send('input.frame', { playerIndex: 0, tick: ++sequence, source: 'touch', actions: {}, touches });
    await flush();
  },
  externalRequests: () => incoming.filter((value) => value.t.startsWith('host.external.')),
  async advance(count, disposed = false, readySignal = 'engine-read') {
    if (!disposed) await flush();
    if (count > 0 && !disposed) await wait(() => signals.find((event) => event.kind === readySignal), 2000);
    return command('tick', count);
  },
  async observe() {
    const game = (await command('observe')) ?? {
      gameTicks: 0,
      renderedFrames: 0,
      audioTicks: 0,
      inputDowns: 0,
      inputUps: 0,
      held: false,
      nativeInputs: 0,
      nativePauses: 0,
      gain: 0,
      registrations: 0,
    };
    return {
      ...game,
      bridgeReady: incoming.some((x) => x.t === 'ready'),
      startupHold: incoming.find((x) => x.t === 'ready')?.payload.startupHold === true,
      progress: incoming.filter((x) => x.t === 'load.progress').length,
      completions: incoming.filter((x) => x.t === 'load.frame').length,
      hostPauses: incoming.filter((x) => x.t === 'host.pause').length,
      order: signals
        .filter((x) => ['restore', 'engine-read', 'render', 'complete'].includes(x.kind))
        .sort((a, b) => a.time - b.time)
        .map((x) => x.kind),
    };
  },
  async escape() {
    await command('escape');
    await flush();
  },
  async resume() {
    send('lifecycle.resume', {});
    await flush();
  },
  async setVolume(volume, mute, musicVolume) {
    send('settings', { volume, mute, musicVolume, textScale: 1, reduceMotion: false });
    await flush();
  },
  dispose: () => command('dispose'),
  writeSave: (bytes) => command('write-save', bytes),
  async writeThenCapture(bytes) {
    const started = now();
    await command('write-save', bytes);
    return { save: await this.capture(), elapsed: now() - started };
  },
  async writeThenSuspend(bytes) {
    const prior = writes().length;
    const started = now();
    await command('write-save', bytes);
    const result = await request('lifecycle.suspend', {});
    if (result.t !== 'lifecycle.suspend.ack') throw new Error('Suspend was not acknowledged');
    const packet = writes()
      .slice(prior)
      .find((value) => value.payload.reason === 'hidden');
    if (!packet) throw new Error('Suspend acknowledged without a host save');
    return { save: await decodeWrite(packet), elapsed: now() - started };
  },
  async writeThenPagehide(bytes) {
    const prior = writes().length;
    const startSignals = signals.length;
    const started = now();
    await command('write-save', bytes);
    await command('pagehide');
    const packet = await wait(() => writes()[prior]);
    const disposed = await wait(() => signals.slice(startSignals).find((event) => event.kind === 'engine-disposed'));
    const posted = await wait(() => signals.slice(startSignals).find((event) => event.kind === 'posted-save'));
    return { save: await decodeWrite(packet), elapsed: now() - started, posted: posted.time, disposed: disposed.time };
  },
  audioRms() {
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
  },
  async read() {
    return (await wait(() => signals.find((event) => event.kind === 'engine-read'))).value;
  },
  pauseCount: () => incoming.filter((event) => event.t === 'host.pause').length,
  saveCount: () => writes().length,
  physicalKeys: () => signals.filter((event) => event.kind === 'physical-key').length,
  controlLayouts: () => incoming.filter((value) => value.t === 'host.controls').map((value) => value.payload.layout),
  flush,
  violations: () => signals.filter((event) => event.kind === 'csp'),
};
