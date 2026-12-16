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
const probeBoot = process.argv.includes('--boot-probe');
if (!directory) throw new Error('Pass the directory containing openrct2.js and openrct2.wasm');
const source = fileURLToPath(new URL('../src/shim-openrct2/owned-data.ts', import.meta.url));
const bundled = await build({
  entryPoints: [source],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'OpenRCT2Test',
  write: false,
});
const worker = `
importScripts('/openrct2.js', '/owned-data.js'${testQueues ? ", '/queue-test.js'" : ''});
(async () => {
  ${testQueues ? 'await OPENRCT2_QUEUE_TEST({ print() {}, printErr() {} });' : ''}
  const logs = [];
  const wasmBinary = new Uint8Array(await (await fetch('/openrct2.wasm')).arrayBuffer());
  const engine = await OPENRCT2_WEB({ wasmBinary, noInitialRun: true, canvas: ${probeBoot ? 'new OffscreenCanvas(640, 480)' : '{ addEventListener() {} }'}, print: value => logs.push(String(value)), printErr: value => logs.push(String(value)) });
  const fs = engine.FS;
  const version = engine.ccall('GetVersion', 'string', [], []);
  fs.mkdir('/persistent');
  const data = OpenRCT2Test.mountOpenRCT2OwnedData(fs, fs.filesystems.WORKERFS, [{ path: 'Data/g1.dat', blob: new Blob(['synthetic marker']) }]);
  if (${probeBoot}) {
    try { postMessage({ version, bootResult: engine.callMain([]), logs }); }
    catch (error) { postMessage({ version, bootError: String(error), logs }); }
    return;
  }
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
  if (request.url === '/') return response.end('<title>Local engine smoke</title>');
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
  const result = await page.evaluate(
    () =>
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
      }),
  );
  const digest = (file) =>
    createHash('sha256')
      .update(readFileSync(resolve(directory, file)))
      .digest('hex');
  const evidence = { ...result, jsSha256: digest('openrct2.js'), wasmSha256: digest('openrct2.wasm') };
  if (probeBoot) {
    process.stdout.write(`${JSON.stringify(evidence)}\n`);
    if (
      typeof result.version !== 'string' ||
      !/^OpenRCT2, .*\b7b4c510\b/u.test(result.version) ||
      result.bootResult !== 0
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
