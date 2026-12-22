import { bootLoveGame } from '../../../../sdk/src/shim-emscripten/love/runtime.js';
import { createCounterGame } from '../../../../sdk/src/test/fixtures/counter-game.js';

Object.defineProperty(navigator, 'getGamepads', {
  configurable: true,
  writable: true,
  value: () => [{ index: 0, connected: true, id: 'fixture', mapping: 'standard', buttons: [], axes: [], timestamp: 0 }],
});

const stats = {
  inputDowns: 0,
  proof: '',
  restored: '',
  focus: '',
  quit: false,
  touches: [],
  text: '',
  backspaces: 0,
  returned: null,
};
const signal = (kind, value, id) =>
  parent.postMessage({ kind, value, id, time: performance.timeOrigin + performance.now() }, '*');
addEventListener('ogm-love-message', ({ detail }) => {
  if (detail.startsWith('ogm-url:fixture:proof:')) {
    stats.proof = detail.slice('ogm-url:fixture:proof:'.length);
    signal('engine-read', { proof: stats.proof });
  }
  if (detail === 'ogm-url:fixture:key') stats.inputDowns++;
  if (detail.startsWith('ogm-url:fixture:restored:')) stats.restored = detail.slice('ogm-url:fixture:restored:'.length);
  if (detail.startsWith('ogm-url:fixture:focus:')) stats.focus = detail.slice('ogm-url:fixture:focus:'.length);
  if (detail === 'ogm-url:fixture:quit') stats.quit = true;
  if (detail.startsWith('ogm-url:fixture:touch:')) stats.touches.push(detail.slice('ogm-url:fixture:touch:'.length));
  if (detail.startsWith('ogm-url:fixture:text:')) stats.text += detail.slice('ogm-url:fixture:text:'.length);
  if (detail === 'ogm-url:fixture:backspace') stats.backspaces++;
  if (detail.startsWith('ogm-url:fixture:return:')) stats.returned = detail.slice('ogm-url:fixture:return:'.length);
});
addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) =>
  signal('csp', { effectiveDirective, blockedURI }),
);
addEventListener('keydown', (event) => {
  if (event.isTrusted && event.code === 'Space') signal('physical-key', event.code);
});
globalThis.ogmEmscriptenFixtureProbe = () => ({ ...stats, gamepads: navigator.getGamepads().length });
let runtime;
addEventListener('message', ({ data, source }) => {
  if (source !== parent || data?.kind !== 'emscripten-fixture-command') return;
  if (data.command === 'escape') {
    for (const type of ['keydown', 'keyup'])
      window.dispatchEvent(new KeyboardEvent(type, { code: 'Escape', key: 'Escape', bubbles: true }));
  }
  if (data.command === 'dispose') runtime?.dispose();
  if (data.command === 'pagehide') dispatchEvent(new PageTransitionEvent('pagehide'));
  signal('reply', globalThis.ogmEmscriptenFixtureProbe(), data.id);
});

const response = await fetch('./configuration.json');
if (!response.ok) throw new Error('Missing LÖVE fixture configuration');
const config = await response.json();
const manifest = {
  ...createCounterGame().module.manifest,
  inputs: {
    actions: { cursor: 'stick', click: 'button', context: 'button', drag: 'button', zoom: 'axis' },
    controls: {
      gameplay: {
        layout: 'tap',
        kind: 'pointer',
        touchEvents: true,
        pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' },
        buttons: [],
      },
    },
  },
  saves: true,
};
runtime = await bootLoveGame({
  config,
  build: 'test',
  hostOrigin: new URLSearchParams(location.search).get('appOrigin'),
  manifest,
  textInput: { kind: 'name', maxLength: 16 },
});
