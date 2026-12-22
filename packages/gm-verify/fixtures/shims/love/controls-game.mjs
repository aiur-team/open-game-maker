/* global location, addEventListener */
import { bootLoveGame } from '../../../../sdk/src/shim-emscripten/love/runtime.js';
import { createCounterGame } from '../../../../sdk/src/test/fixtures/counter-game.js';

const log = (globalThis.loveLog = []);
addEventListener('ogm-love-message', ({ detail }) => {
  if (detail.startsWith('ogm-url:fixture:')) log.push(detail.slice('ogm-url:fixture:'.length));
});
const response = await fetch(`./${new URLSearchParams(location.search).get('fixture')}.json`);
const { config, manifest } = await response.json();
const base = { ...createCounterGame().module.manifest, saves: false };
await bootLoveGame({ config, build: 'test', manifest: { ...base, ...manifest } });
