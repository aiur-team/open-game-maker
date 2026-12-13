// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env as inheritedEnv } from 'node:process';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

import { expect, it } from 'vitest';

const recipe = fileURLToPath(new URL('../../scripts/build-browser-wasm.mjs', import.meta.url));

// Model the pinned loader's detached download and synchronous preRun dispatch.
const preloadGlue = `async function fixtureFactory(Module, _scriptName, fetchRemotePackage, mountData) {
  let readyPromiseResolve;
  let readyPromiseReject;
  async function loadPackage(metadata){
    const REMOTE_PACKAGE_BASE = 'engine.data';
    const REMOTE_PACKAGE_SIZE = metadata.size;
    var REMOTE_PACKAGE_NAME=Module["locateFile"]?Module["locateFile"](REMOTE_PACKAGE_BASE,""):REMOTE_PACKAGE_BASE;
    var fetchPromise;
    let fetched = Module.getPreloadedPackage?.(REMOTE_PACKAGE_NAME, REMOTE_PACKAGE_SIZE);
    if (!fetched) {fetchPromise=fetchRemotePackage(REMOTE_PACKAGE_NAME,REMOTE_PACKAGE_SIZE)}
    async function runWithFS(Module){
      if (!fetched) fetched = await fetchPromise;
      async function processPackageData(data) {
        await mountData(data);
        readyPromiseResolve();
      }
      processPackageData(fetched)}
    Module.preRun = [runWithFS];
  }
  loadPackage({size: 12});
  await new Promise(resolve => setTimeout(resolve, 0));
  Module.preRun[0](Module);
  return new Promise((resolve, reject) => { readyPromiseResolve = resolve; readyPromiseReject = reject; });
}`;

const checkPreload = `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const entry = process.argv[1];
const url = pathToFileURL(entry).href;
const factory = entry.endsWith('.mjs')
  ? (await import(url)).default
  : runInNewContext(readFileSync(entry, 'utf8') + '\\nfixtureFactory;', { URL, setTimeout });
await factory({}, url, async (dataUrl) => {
  assert.equal(dataUrl, new URL('engine.data', url).href);
  return 'fixture data';
}, async (data) => assert.equal(data, 'fixture data'));
await factory({ locateFile: (name) => 'custom/' + name }, url, async (dataUrl) => {
  assert.equal(dataUrl, 'custom/engine.data');
  return 'fixture data';
}, async (data) => assert.equal(data, 'fixture data'));
await assert.rejects(factory({ locateFile: () => { throw new Error('Invalid data path'); } }, url), /Invalid data path/);
await assert.rejects(factory({}, url, async () => { throw new Error('HTTP 404'); }), /HTTP 404/);
await assert.rejects(factory({}, url, async () => 'fixture data', async () => {
  throw new RangeError('Out of memory');
}), /Out of memory/);
`;

it.each([
  { threads: false, data: false },
  { threads: false, data: true },
  { threads: true, data: false },
  { threads: true, data: true },
])('couples link flags, runtime declaration and sidecars (threads: $threads, data: $data)', ({ threads, data }) => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-wasm-recipe-'));
  try {
    const compiler = join(root, 'emcc');
    writeFileSync(
      compiler,
      `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const flags = process.argv.slice(2);
if (flags[0] === '--version') {
  console.log('emcc (Emscripten gcc/clang-like replacement + linker emulating GNU ld) 5.0.4 (revision)');
} else {
  if (process.env.EMCC_CFLAGS) process.exit(9);
  const name = flags[flags.indexOf('-o') + 1];
  const worker = 'function worker() { var pthreadMainJs=_scriptName; return new Worker(pthreadMainJs,{name:"em-pthread"}); }';
  const preload = ${JSON.stringify(preloadGlue)} + (name.endsWith('.mjs') ? '\\nexport default fixtureFactory;' : '');
  writeFileSync('flags.json', JSON.stringify(flags));
  writeFileSync(name, [
    flags.includes('-pthread') ? worker : '',
    flags.includes('--preload-file') ? preload : '',
  ].join('\\n'));
  writeFileSync('engine.wasm', Buffer.from('0061736d01000000', 'hex'));
  if (flags.includes('--preload-file')) writeFileSync('engine.data', 'fixture data');
}`,
      { mode: 0o700 },
    );
    const source = join(root, 'demo.c');
    writeFileSync(source, 'int main(void) { return 0; }');
    const output = join(root, 'out');
    const invocation = [
      recipe,
      '--out',
      output,
      ...(threads ? ['--threads'] : []),
      ...(data ? ['--data', source] : []),
      source,
    ];
    const env = { ...inheritedEnv, PATH: `${root}:${inheritedEnv['PATH']}`, EMCC_CFLAGS: '-sDYNAMIC_EXECUTION=1' };
    const result = spawnSync(process.execPath, invocation, { env, encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);

    const entry = join(output, threads ? 'engine.js' : 'engine.mjs');
    const glue = readFileSync(entry, 'utf8');
    const flags = JSON.parse(readFileSync(join(output, 'flags.json'), 'utf8')) as string[];
    expect(flags).toEqual(expect.arrayContaining(['-sDYNAMIC_EXECUTION=0', '-msimd128', '-mbulk-memory']));
    expect(flags.includes('-pthread')).toBe(threads);
    expect(flags.some((flag) => flag.includes('CROSS_ORIGIN'))).toBe(false);
    expect(glue.includes('URL.createObjectURL(new Blob')).toBe(threads);
    expect(glue.includes('var pthreadMainJs=ogmPthreadUrl(_scriptName);')).toBe(threads);
    expect(glue).not.toContain('var pthreadMainJs=_scriptName;');
    if (data) {
      expect(glue).toContain('Module["locateFile"]?Module["locateFile"](REMOTE_PACKAGE_BASE,"")');
      expect(glue).toContain(
        `new URL(REMOTE_PACKAGE_BASE,${threads ? '_scriptName || self.location.href' : 'import.meta.url'}).href`,
      );
      const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', checkPreload, entry], {
        encoding: 'utf8',
        timeout: 5_000,
      });
      expect(probe.status, probe.stderr || probe.error?.message).toBe(0);
    }
    expect(JSON.parse(readFileSync(join(output, 'wasm-runtime.json'), 'utf8'))).toEqual({
      family: 'emscripten',
      features: ['simd', 'bulk-memory'],
      threads,
    });
    for (const name of data ? ['engine.wasm', 'engine.data'] : ['engine.wasm']) {
      expect(brotliDecompressSync(readFileSync(join(output, `${name}.br`)))).toEqual(readFileSync(join(output, name)));
    }
    const repeated = spawnSync(process.execPath, invocation, { env, encoding: 'utf8' });
    expect(repeated.status).not.toBe(0);
    expect(readFileSync(entry, 'utf8')).toBe(glue);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
