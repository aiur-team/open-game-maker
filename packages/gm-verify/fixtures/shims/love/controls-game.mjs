/* global location, addEventListener */
import { GM_PAUSE_EVENT } from '../../../../sdk/src/audio/unlock.js';
import { bootLoveGame } from '../../../../sdk/src/shim-emscripten/love/runtime.js';
import { createCounterGame } from '../../../../sdk/src/test/fixtures/counter-game.js';

const log = (globalThis.loveLog = []);
addEventListener('ogm-love-message', ({ detail }) => {
  if (detail.startsWith('ogm-url:fixture:')) log.push(detail.slice('ogm-url:fixture:'.length));
});
/* The host's resume arrives later than its call returns, and a key pressed before it is lost. */
globalThis.loveResumes = 0;
addEventListener(GM_PAUSE_EVENT, ({ detail }) => (globalThis.loveResumes += detail.paused ? 0 : 1));
const response = await fetch(`./${new URLSearchParams(location.search).get('fixture')}.json`);
const { config, manifest, textInput } = await response.json();
const base = { ...createCounterGame().module.manifest, saves: false };
await bootLoveGame({ config, build: 'test', manifest: { ...base, ...manifest }, textInput });
