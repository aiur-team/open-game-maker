import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/* A game whose file stops arriving on its first load, so its bar stays near 10 % while the frame stays alive. */
const runtime = await boot(createCounterGame().module, {
  hostOrigin: new URL(document.referrer).origin,
  build: 'test',
});
runtime.send('load.progress', { phase: 'boot', loaded: 1, total: 10, cachedBytes: 0 });
// Room traffic is a sign of life but not load progress: it keeps the frame's older silence timers from ending the load.
const chatter = setInterval(() => runtime.send('net.ready', { ready: false }), 2_000);
const request = new XMLHttpRequest();
request.open('GET', './data.bin');
request.responseType = 'arraybuffer';
// The host gives up on a file idle for 30 s; this game then stays stuck, as one that ignores a failed file would.
request.onload = () => {
  if (request.status !== 200) return;
  clearInterval(chatter);
  const { byteLength } = request.response as ArrayBuffer;
  runtime.send('load.progress', { phase: 'ready', loaded: 10, total: 10, cachedBytes: 0 });
  runtime.send('load.done', {
    ms: performance.now(),
    fetchedBytes: byteLength,
    cachedBytes: 0,
    fetchedFiles: 1,
    cachedFiles: 0,
    persisted: false,
  });
  window.dispatchEvent(new Event('gm-frame-ready'));
};
request.send();
