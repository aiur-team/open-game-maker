/* global fetch, parent, performance, addEventListener, dispatchEvent, CustomEvent, window, KeyboardEvent, URLSearchParams, location */
import { bootExternalGame } from '../../../../sdk/src/external/index.js';
import { emscriptenAdapter, createEmscriptenGameAdapter } from '../../../../sdk/src/shim-emscripten/index.js';
import { createCounterGame } from '../../../../sdk/src/test/fixtures/counter-game.js';
Object.defineProperty(navigator, 'getGamepads', {
  configurable: true,
  writable: true,
  value: () => [{ index: 0, connected: true, id: 'fixture', mapping: 'standard', buttons: [], axes: [], timestamp: 0 }],
});
let xhrAttempts = 0;
const xhrOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (...args) {
  xhrAttempts++;
  return xhrOpen.apply(this, args);
};
const configuration = await fetch('./configuration.json');
if (!configuration.ok) throw new Error('Missing Emscripten fixture configuration');
const config = await configuration.json();
function signal(kind, value, id) {
  parent.postMessage({ kind, value, id, time: performance.timeOrigin + performance.now() }, '*');
}
const postPortMessage = MessagePort.prototype.postMessage;
MessagePort.prototype.postMessage = function (value, ...args) {
  const result = postPortMessage.call(this, value, ...args);
  if (value?.kind === 'ogm.save.binary.v1' && value.type === 'save.write') signal('posted-save', value.reason);
  return result;
};
addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) =>
  signal('csp', { effectiveDirective, blockedURI }),
);
addEventListener('keydown', (event) => {
  if (event.isTrusted && event.code === 'Space') signal('physical-key', event.code);
});
let runtime;
addEventListener('message', ({ data, source }) => {
  if (source !== parent || data?.kind !== 'emscripten-fixture-command') return;
  if (data.command === 'tick') dispatchEvent(new CustomEvent('synthetic-engine-opportunity', { detail: data.value }));
  if (data.command === 'write-save') dispatchEvent(new CustomEvent('synthetic-write-save', { detail: data.value }));
  if (data.command === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
  if (data.command === 'escape') {
    for (const type of ['keydown', 'keyup'])
      window.dispatchEvent(new KeyboardEvent(type, { code: 'Escape', key: 'Escape', bubbles: true }));
  }
  if (data.command === 'dispose') runtime?.dispose();
  const observation = globalThis.ogmEmscriptenFixtureProbe?.();
  signal('reply', observation ? { ...observation, xhrAttempts } : null, data.id);
});
const manifest = emscriptenAdapter.configureManifest(
  { ...createCounterGame().module.manifest, inputs: { actions: {} }, saves: true },
  config,
);
runtime = await bootExternalGame({
  build: 'test',
  hostOrigin: new URLSearchParams(location.search).get('appOrigin'),
  manifest,
  adapter: createEmscriptenGameAdapter(config, manifest),
});
