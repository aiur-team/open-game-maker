import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launch, serveStatic } from '@ogm/gm-verify';
import { expect, it } from 'vitest';

import { c14Suspend } from '../src/checks/c14-suspend.js';
import { HOST_HTML } from '../src/host-page/api.js';
import { BrowserSession } from '../src/session.js';
import { fakeContext, MANIFEST } from './fake-session.js';

it('observes a fresh save followed by its correlated suspend ack through the real host', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-conformance-suspend-'));
  const hostDir = join(root, 'host');
  const gameDir = join(root, 'game');
  const manifest = {
    ...MANIFEST,
    portable: {
      standard: 1 as const,
      targets: ['mini' as const],
      requires: ['canvas2d-subset' as const],
      render: { default: { api: 'canvas2d-subset' as const, fit: 'integer' as const } },
    },
  };
  await mkdir(hostDir);
  await mkdir(gameDir);
  await copyFile(new URL('../dist/host-page/main.js', import.meta.url), join(hostDir, 'main.js'));
  await writeFile(join(hostDir, 'index.html'), HOST_HTML);
  await writeFile(
    join(gameDir, 'index.html'),
    '<!doctype html><p>Portable fixture</p><script src="./game.js"></script>',
  );
  await writeFile(
    join(gameDir, 'game.js'),
    `const host = new URL(document.referrer).origin;
let frame = 0;
let sequence = 0;
addEventListener('message', (event) => {
  if (event.source !== parent || event.origin !== host || !event.ports[0]) return;
  const port = event.ports[0];
  const send = (t, payload, replyTo) => port.postMessage(JSON.stringify({v:1,id:'fixture-'+(++sequence),t,payload,replyTo}));
  port.onmessage = ({data}) => {
    const message = JSON.parse(data);
    if (message.t === 'test.advanceTime') frame += Math.round(message.payload.ms * 60 / 1000);
    if (message.t.startsWith('test.')) send('test.result', {ok:true,value:null}, message.id);
    if (message.t === 'lifecycle.suspend') {
      send('save.write', {saveSchemaVersion: 1, data: { frame }});
      send('lifecycle.suspend.ack', {}, message.id);
    }
  };
  window.__ready = true;
  send('ready', {protocol: 1, marks: [], manifest: ${JSON.stringify(manifest)}});
});
parent.postMessage(JSON.stringify({v:1,id:'hello',t:'hello',payload:{protocol:1}}), host);`,
  );
  const host = await serveStatic(hostDir);
  const game = await serveStatic(gameDir, { game: true });
  const browser = await launch(true);
  try {
    const context = fakeContext(
      { manifest },
      {
        open: (overrides) =>
          BrowserSession.open(
            browser,
            { host: host.url, games: { published: game.url, test: game.url } },
            {
              build: 'test',
              capabilities: [],
              viewport: { width: 640, height: 480 },
              safe: { top: 0, right: 0, bottom: 0, left: 0 },
              ...overrides,
            },
          ),
      },
    );
    const result = await c14Suspend.run(context);
    expect(result.status, result.detail).toBe('pass');
    expect(result.detail).toMatch(/save v1 flushed and acknowledged in \d+ ms/);
  } finally {
    await browser.close();
    await Promise.all([host.close(), game.close()]);
    await rm(root, { recursive: true, force: true });
  }
});
