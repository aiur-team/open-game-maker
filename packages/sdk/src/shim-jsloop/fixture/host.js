/* global AudioContext, TextDecoder, TextEncoder, URL, devicePixelRatio, document, window */
import { HostBridge, hostAudioOutput, packImportedSave, signalStorage, unpackImportedSave } from '/host-runtime.js';

const iframe = document.querySelector('iframe');
const source = new URL(iframe.dataset.src);
const bridge = new HostBridge({
  iframe,
  origin: source.origin,
  opaqueOrigin: true,
  role: () => 'owner',
  hello: {
    protocol: 1,
    capabilities: ['host.pause', 'host.menuResume'],
    mode: 'play',
    build: 'draft',
    playerIndex: 0,
    startupHold: true,
  },
});
const messages = [];
const settings = { volume: 0.35, mute: false, textScale: 1, reduceMotion: false };
const send = (type, payload = {}) => bridge.send(type, payload);
const resize = () => {
  const { width: w, height: h } = iframe.getBoundingClientRect();
  send('viewport', {
    w,
    h,
    dpr: devicePixelRatio,
    orientation: w > h ? 'landscape' : 'portrait',
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  });
};

window.__signalHost = {
  send,
  messages,
  settings,
  csp: [],
  async restore(entries, namespace) {
    const compatibility = namespace ? { ...signalStorage.compatibility, namespace } : signalStorage.compatibility;
    const saveSchemaVersion = signalStorage.saveSchemaVersion;
    const data = await packImportedSave({
      saveSchemaVersion,
      compatibility,
      files: [{ path: 'local-storage.json', bytes: new TextEncoder().encode(JSON.stringify(Object.entries(entries))) }],
    });
    return bridge.restoreSave({ saveSchemaVersion, data });
  },
  async capture() {
    const snapshot = await bridge.captureSave();
    const bundle = await unpackImportedSave(snapshot.data);
    const file = bundle.files.find(({ path }) => path === 'local-storage.json');
    return file ? Object.fromEntries(JSON.parse(new TextDecoder().decode(file.bytes))) : {};
  },
};
window.addEventListener('resize', resize);
window.addEventListener('message', (event) => {
  if (event.source !== iframe.contentWindow || event.origin !== 'null') return;
  if (event.data?.csp) window.__signalHost.csp.push(`${event.data.directive}: ${event.data.csp}`);
  if (typeof event.data === 'string' && JSON.parse(event.data).t === 'hello')
    window.__signalHost.frameOrigin = event.origin;
});
for (const t of ['load.frame', 'load.done', 'host.pause']) {
  bridge.on(t, (payload) => {
    messages.push({ t, payload });
    if (t === 'host.pause') send('lifecycle.pause');
  });
}
void bridge.whenReady.then((payload) => {
  messages.push({ t: 'ready', payload });
  send('settings', settings);
  resize();
});

const hostButton = document.querySelector('#mirror-gesture');
if (hostButton) {
  const context = new AudioContext();
  const meter = context.createAnalyser();
  meter.connect(context.destination);
  const output = hostAudioOutput(iframe, { context, destination: meter, held: true });
  hostButton.addEventListener('click', async () => {
    await context.resume();
    output.release();
    send('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { launch: true } });
  });
  window.__signalHost.measure = () => {
    const samples = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
  };
}

iframe.src = source.href;
