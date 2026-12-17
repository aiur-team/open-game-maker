import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const directory = process.argv[2];
const testQueues = process.argv.includes('--queue-tests');
const hostProbe = process.argv.includes('--host-probe');
const probeBoot = process.argv.includes('--boot-probe') || hostProbe;
const fakeAudio = process.argv.includes('--fake-audio');
const failingAudio = process.argv.includes('--failing-audio');
if (hostProbe && (testQueues || fakeAudio || failingAudio)) throw new Error('Invalid smoke options');
if ((fakeAudio || failingAudio) && (!probeBoot || (fakeAudio && failingAudio))) throw new Error('Invalid audio probe');
if (!directory) throw new Error('Pass the directory containing openrct2.js and openrct2.wasm');
const source = fileURLToPath(new URL('../src/shim-openrct2/index.ts', import.meta.url));
const bundled = await build({
  entryPoints: [source],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'OpenRCT2Test',
  write: false,
});
const worker = hostProbe
  ? `
importScripts('/openrct2.js', '/owned-data.js');
const logs = [];
const sprites = count => {
  const bytes = new Uint8Array(8 + count * 16 + 1024);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, count, true);
  view.setUint32(4, 1024, true);
  for (let i = 0; i < count; i++) {
    view.setInt16(8 + i * 16 + 4, 1, true);
    view.setInt16(8 + i * 16 + 6, 1, true);
  }
  return bytes;
};
const runtimeFiles = [
  ...['en-US', 'en-GB'].map(name => ({ path: 'language/' + name + '.txt', blob: new Blob(['# synthetic']) })),
  ...[['g2.dat', 173], ['palettes.dat', 238], ['fonts.dat', 1026], ['tracks.dat', 8685]].map(([path, count]) => ({ path, blob: new Blob([sprites(count)]) })),
];
let engine;
let draws = 0;
let inputs = 0;
let onDraw = () => {};
OpenRCT2Test.connectOpenRCT2Worker(self, canvas => {
  const getContext = canvas.getContext.bind(canvas);
  canvas.getContext = (kind, ...options) => {
    const context = getContext(kind, ...options);
    if (context) for (const name of ['drawArrays', 'drawElements', 'putImageData', 'drawImage']) {
      if (typeof context[name] !== 'function') continue;
      const draw = context[name].bind(context);
      context[name] = (...args) => { const result = draw(...args); draws++; if (draws === 1) onDraw(); return result; };
    }
    return context;
  };
  return OpenRCT2Test.createOpenRCT2NativePort({
    canvas, wasmBinary: new Uint8Array(), runtimeFiles,
    async createEngine(options) {
      const wasmBinary = new Uint8Array(await (await fetch('/openrct2.wasm')).arrayBuffer());
      engine = await OPENRCT2_WEB({ ...options, wasmBinary, print: value => logs.push(String(value)), printErr: value => logs.push(String(value)) });
      return engine;
    },
    observeFirstFrame(_canvas, firstFrame) { onDraw = firstFrame; return () => { onDraw = () => {}; }; },
    input: { dispatch() { inputs++; }, release() {}, dispose() {} },
  });
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'probe') return;
  let writable = true;
  try { engine.FS.writeFile('/RCT/Data/g1.dat', new Uint8Array([1])); } catch { writable = false; }
  postMessage({ type: 'probe-result', draws, inputs, writable, version: engine.ccall('GetVersion', 'string', [], []), logs });
});
`
  : `
importScripts('/openrct2.js', '/owned-data.js'${testQueues ? ", '/queue-test.js'" : ''});
const canvasReady = ${probeBoot ? 'new Promise(resolve => { self.onmessage = event => resolve(event.data.canvas); })' : 'undefined'};
(async () => {
  ${testQueues ? 'await OPENRCT2_QUEUE_TEST({ print() {}, printErr() {} });' : ''}
  const logs = [];
  const wasmBinary = new Uint8Array(await (await fetch('/openrct2.wasm')).arrayBuffer());
  const canvas = ${probeBoot ? 'await canvasReady' : '{ addEventListener() {} }'};
  let draws = 0;
  let onDraw = () => {};
  if (${probeBoot}) {
    const getContext = canvas.getContext.bind(canvas);
    canvas.getContext = (kind, ...options) => {
      const context = getContext(kind, ...options);
      if (context) for (const name of ['drawArrays', 'drawElements', 'putImageData', 'drawImage']) {
        if (typeof context[name] !== 'function') continue;
        const draw = context[name].bind(context);
        context[name] = (...args) => { const result = draw(...args); draws++; if (draws === 1) onDraw(); return result; };
      }
      return context;
    };
  }
  let audioFactories = 0;
  const audioContext = () => {
    audioFactories++;
    if (${failingAudio}) throw new Error('Synthetic audio unavailable');
    return {
      state: 'running', sampleRate: 44100, destination: {},
      createScriptProcessor() { return { connect() {}, disconnect() {} }; },
      close() {}, resume() {},
    };
  };
  const sprites = count => {
    const bytes = new Uint8Array(8 + count * 16 + 1024);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, count, true);
    view.setUint32(4, 1024, true);
    for (let i = 0; i < count; i++) {
      view.setInt16(8 + i * 16 + 4, 1, true);
      view.setInt16(8 + i * 16 + 6, 1, true);
    }
    return bytes;
  };
  const files = [{ path: 'Data/g1.dat', blob: new Blob([${probeBoot ? 'sprites(29294)' : "'synthetic marker'"}]) }];
  if (${probeBoot}) {
    const runtimeFiles = [
      ...['en-US', 'en-GB'].map(name => ({ path: 'language/' + name + '.txt', blob: new Blob(['# synthetic']) })),
      ...[['g2.dat', 173], ['palettes.dat', 238], ['fonts.dat', 1026], ['tracks.dat', 8685]].map(([path, count]) => ({ path, blob: new Blob([sprites(count)]) })),
    ];
    let engine;
    let frames = 0;
    let input = 0;
    const native = OpenRCT2Test.createOpenRCT2NativePort({
      canvas, wasmBinary, runtimeFiles,
      async createEngine(options) {
        engine = await OPENRCT2_WEB({ ...options, print: value => logs.push(String(value)), printErr: value => logs.push(String(value)) });
        return engine;
      },
      observeFirstFrame(_canvas, firstFrame) { onDraw = firstFrame; return () => { onDraw = () => {}; }; },
      input: { dispatch() { input++; }, release() {}, dispose() {} },
      ${fakeAudio || failingAudio ? 'audio: { context: audioContext, setVolume() {}, setPaused() {}, dispose() {} },' : ''}
    });
    try {
      await native.start({ files, paused: false, settings: { mute: true, volume: 0 }, signal: new AbortController().signal, firstFrame: () => { frames++; }, failed() {} });
      const version = engine.ccall('GetVersion', 'string', [], []);
      let writable = true;
      try { engine.FS.writeFile('/RCT/Data/g1.dat', new Uint8Array([1])); } catch { writable = false; }
      let runtimeWritable = true;
      try { engine.FS.writeFile('/OpenRCT2/language/en-US.txt', 'changed'); } catch { runtimeWritable = false; }
      native.dispatchInput({ playerIndex: 0, actions: {}, tick: 0, source: 'keyboard' });
      setTimeout(() => {
        native.setPaused(true);
        const beforePause = draws;
        native.dispatchInput({ playerIndex: 0, actions: {}, tick: 1, source: 'keyboard' });
        setTimeout(() => {
          const pausedDraws = draws - beforePause;
          native.setPaused(false);
          setTimeout(() => {
            const resumedDraws = draws - beforePause;
            native.dispose();
            postMessage({ version, draws, frames, input, pausedDraws, resumedDraws, writable, runtimeWritable, audioFactories, logs });
          }, 600);
        }, 200);
      }, 600);
    }
    catch (error) { postMessage({ bootError: String(error), logs }); }
    return;
  }
  const engine = await OPENRCT2_WEB({ wasmBinary, noInitialRun: true, canvas, print: value => logs.push(String(value)), printErr: value => logs.push(String(value)) });
  const fs = engine.FS;
  const version = engine.ccall('GetVersion', 'string', [], []);
  fs.mkdir('/persistent');
  const data = OpenRCT2Test.mountOpenRCT2OwnedData(fs, fs.filesystems.WORKERFS, files);
  const mainResult = engine.callMain(['--version']);
  let writable = true;
  try { fs.writeFile('/RCT/Data/g1.dat', new Uint8Array([1])); } catch { writable = false; }
  const marker = new TextDecoder().decode(fs.readFile('/RCT/Data/g1.dat'));
  data.restorePark(new Uint8Array([1, 3, 5]));
  const park = Array.from(data.capturePark());
  data.dispose();
  postMessage({ version, mainResult, marker, writable, park, queues: ${testQueues} });
})().catch(error => postMessage({ error: String(error) }));
`;
const server = http.createServer((request, response) => {
  if (request.url === '/')
    return response.end(
      '<title>Local engine smoke</title>' + (hostProbe ? '<script src="/owned-data.js"></script>' : ''),
    );
  if (request.url === '/worker.js' || request.url === '/owned-data.js') {
    response.setHeader('content-type', 'text/javascript');
    return response.end(request.url === '/worker.js' ? worker : bundled.outputFiles[0].contents);
  }
  if (
    ['/openrct2.js', '/openrct2.wasm', ...(testQueues ? ['/queue-test.js', '/queue-test.wasm'] : [])].includes(
      request.url,
    )
  ) {
    response.setHeader('content-type', request.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
    return createReadStream(resolve(directory, request.url.slice(1)))
      .on('error', () => response.writeHead(404).end())
      .pipe(response);
  }
  response.writeHead(404).end();
});
await new Promise((resolveServer) => server.listen(0, '127.0.0.1', resolveServer));
let browser;
try {
  browser = await chromium.launch({
    args: [
      '--use-angle=gl-egl',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const result = hostProbe
    ? await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        document.body.append(canvas);
        const offscreen = canvas.transferControlToOffscreen();
        const worker = new Worker('/worker.js');
        const port = OpenRCT2Test.createOpenRCT2WorkerPort({ createWorker: () => worker, canvas: offscreen });
        const bytes = new Uint8Array(8 + 29294 * 16 + 1024);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, 29294, true);
        view.setUint32(4, 1024, true);
        for (let i = 0; i < 29294; i++) {
          view.setInt16(8 + i * 16 + 4, 1, true);
          view.setInt16(8 + i * 16 + 6, 1, true);
        }
        const config = {
          sourceRevision: 'a'.repeat(40),
          files: [{ path: 'data/g1.dat', blob: new Blob([bytes]) }],
          port,
        };
        const manifest = OpenRCT2Test.openRCT2V1Adapter.configureManifest(
          { inputs: { actions: { move: 'button' } }, saves: true },
          config,
        );
        const adapter = OpenRCT2Test.createOpenRCT2ExternalAdapter(config, manifest);
        let frames = 0;
        const context = {
          host: {
            capabilities: new Set(),
            viewport: {},
            settings: {
              onChange: (callback) => {
                callback({ mute: true, volume: 0 });
                return () => {};
              },
            },
          },
          signal: new AbortController().signal,
          progress() {},
          firstFrame() {
            frames++;
          },
          isPaused: () => false,
        };
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const probe = () =>
          new Promise((resolve, reject) => {
            const cleanup = () => {
              clearTimeout(timer);
              worker.removeEventListener('message', listener);
              worker.removeEventListener('error', onError);
            };
            const listener = (event) => {
              if (event.data?.type !== 'probe-result') return;
              cleanup();
              resolve(event.data);
            };
            const onError = () => {
              cleanup();
              reject(new Error('Worker failed during probe'));
            };
            const timer = setTimeout(() => {
              cleanup();
              reject(new Error('Worker probe timed out'));
            }, 5_000);
            worker.addEventListener('message', listener);
            worker.addEventListener('error', onError);
            worker.postMessage({ type: 'probe' });
          });
        try {
          await Promise.race([
            adapter.start(context),
            wait(30_000).then(() => {
              throw new Error('Host startup timed out');
            }),
          ]);
          adapter.input.bindings.move(true, 0);
          await wait(300);
          const running = await probe();
          adapter.pause();
          await wait(100);
          const paused = await probe();
          adapter.input.bindings.move(false, 0);
          await wait(200);
          const held = await probe();
          adapter.resume();
          await wait(300);
          const resumed = await probe();
          return { frames, saves: manifest.saves, running, paused, held, resumed };
        } finally {
          adapter.dispose();
        }
      })
    : await page.evaluate(
        (transferCanvas) =>
          new Promise((resolveWorker, reject) => {
            const engine = new Worker('/worker.js');
            const timer = setTimeout(() => reject(new Error('Worker timed out')), 30_000);
            engine.onerror = (event) => {
              clearTimeout(timer);
              reject(new Error(event.message));
            };
            engine.onmessage = (event) => {
              clearTimeout(timer);
              engine.terminate();
              resolveWorker(event.data);
            };
            if (transferCanvas) {
              const canvas = document.createElement('canvas');
              canvas.width = 640;
              canvas.height = 480;
              document.body.append(canvas);
              const offscreen = canvas.transferControlToOffscreen();
              engine.postMessage({ canvas: offscreen }, [offscreen]);
            }
          }),
        probeBoot,
      );
  const digest = (file) =>
    createHash('sha256')
      .update(readFileSync(resolve(directory, file)))
      .digest('hex');
  const evidence = { ...result, jsSha256: digest('openrct2.js'), wasmSha256: digest('openrct2.wasm') };
  if (hostProbe) {
    process.stdout.write(`${JSON.stringify(evidence)}\n`);
    assert.equal(result.frames, 1);
    assert.equal(result.saves, false);
    assert.match(result.running.version, /^OpenRCT2, .*\b7b4c510\b/u);
    assert.ok(result.running.draws > 0);
    assert.equal(result.running.inputs, 1);
    assert.equal(result.running.writable, false);
    assert.equal(result.held.draws, result.paused.draws);
    assert.equal(result.held.inputs, result.paused.inputs);
    assert.ok(result.resumed.draws > result.held.draws);
    assert.ok(result.running.logs.some((line) => line.includes('Using dummy audio context')));
  } else if (probeBoot) {
    process.stdout.write(`${JSON.stringify(evidence)}\n`);
    if (
      typeof result.version !== 'string' ||
      !/^OpenRCT2, .*\b7b4c510\b/u.test(result.version) ||
      result.bootError !== undefined ||
      result.draws < 1 ||
      result.frames !== 1 ||
      result.input !== 1 ||
      result.pausedDraws !== 0 ||
      result.resumedDraws < 1 ||
      result.writable !== false ||
      result.runtimeWritable !== false ||
      result.logs?.some((line) => line.includes('FATAL')) ||
      ((fakeAudio || failingAudio) && result.audioFactories !== 1) ||
      (fakeAudio && result.logs?.some((line) => line.includes('Failed to create audio context'))) ||
      (failingAudio && !result.logs?.some((line) => line.includes('Using dummy audio context')))
    ) {
      process.exitCode = 1;
    }
  } else {
    assert.match(result.version, /^OpenRCT2, .*\b7b4c510\b/u);
    assert.equal(result.mainResult, 0);
    assert.equal(result.marker, 'synthetic marker');
    assert.equal(result.writable, false);
    assert.deepEqual(result.park, [1, 3, 5]);
    assert.equal(result.queues, testQueues);
    process.stdout.write(`${JSON.stringify(evidence)}\n`);
  }
} finally {
  await browser?.close();
  server.close();
}
