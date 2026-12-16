/* global fetch, parent, performance, addEventListener, dispatchEvent, CustomEvent, window, KeyboardEvent, URLSearchParams, location */
import { bootExternalGame } from '../../../../sdk/src/external/index.js';
import { emscriptenAdapter, createEmscriptenGameAdapter } from '../../../../sdk/src/shim-emscripten/index.js';
import { createCounterGame } from '../../../../sdk/src/test/fixtures/counter-game.js';
const configuration = await fetch('./configuration.json');
if (!configuration.ok) throw new Error('Missing Emscripten fixture configuration');
const config = await configuration.json();
function signal(kind, value, id) {
  parent.postMessage({ kind, value, id, time: performance.timeOrigin + performance.now() }, '*');
}
addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) =>
  signal('csp', { effectiveDirective, blockedURI }),
);
let runtime;
addEventListener('message', ({ data, source }) => {
  if (source !== parent || data?.kind !== 'emscripten-fixture-command') return;
  if (data.command === 'tick') dispatchEvent(new CustomEvent('synthetic-engine-opportunity', { detail: data.value }));
  if (data.command === 'escape') {
    for (const type of ['keydown', 'keyup'])
      window.dispatchEvent(new KeyboardEvent(type, { code: 'Escape', key: 'Escape', bubbles: true }));
  }
  if (data.command === 'dispose') runtime?.dispose();
  signal('reply', globalThis.ogmEmscriptenFixtureProbe?.() ?? null, data.id);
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
