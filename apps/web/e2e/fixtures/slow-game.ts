import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/* A game that can only start once one big file is in, as House of Loki needs its cartridge (#3357). */
const runtime = await boot(createCounterGame().module, {
  hostOrigin: new URL(document.referrer).origin,
  build: 'test',
});
const request = new XMLHttpRequest();
request.open('GET', './data.bin');
request.responseType = 'arraybuffer';
request.onprogress = ({ loaded, total }) =>
  runtime.send('load.progress', { phase: 'boot', loaded, total: total || loaded * 2, cachedBytes: 0 });
request.onload = () => {
  const { byteLength } = request.response as ArrayBuffer;
  runtime.send('load.progress', { phase: 'ready', loaded: 1, total: 1, cachedBytes: 0 });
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
