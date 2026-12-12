import { execFileSync } from 'node:child_process';
import { error as reportError } from 'node:console';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import process, { env as inheritedEnv } from 'node:process';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { constants, createBrotliCompress } from 'node:zlib';

const EMSCRIPTEN_VERSION = '5.0.4';
const inputExtensions = new Set(['.c', '.cc', '.cpp', '.cxx', '.o', '.a']);
const requiredFeatures = { simd: '-msimd128', 'bulk-memory': '-mbulk-memory' };
const pthreadEntry = 'var pthreadMainJs=_scriptName;';
const preloadUrl = 'Module["locateFile"]?Module["locateFile"](REMOTE_PACKAGE_BASE,""):REMOTE_PACKAGE_BASE;';

function patchPthreadWorker(glue) {
  if (glue.split(pthreadEntry).length !== 2) throw new Error('Unexpected Emscripten pthread worker glue');
  // A classic Blob worker can import the checked, staged script synchronously in an opaque frame.
  // Emscripten 5.0.4 rejects CROSS_ORIGIN together with DYNAMIC_EXECUTION=0.
  const entry = `let ogmWorkerEntry;
function ogmPthreadUrl(scriptUrl) {
  const bootstrap = 'importScripts(' + JSON.stringify(scriptUrl) + ')';
  return ogmWorkerEntry ??= URL.createObjectURL(new Blob([bootstrap], { type: 'text/javascript' }));
}
`;
  return entry + glue.replace(pthreadEntry, 'var pthreadMainJs=ogmPthreadUrl(_scriptName);');
}

function patchPreloadLoader(glue, threads) {
  const load = 'async function loadPackage(metadata){';
  const download = 'fetchPromise=fetchRemotePackage(REMOTE_PACKAGE_NAME,REMOTE_PACKAGE_SIZE)';
  const mount = 'async function runWithFS(Module){';
  const unpack = 'processPackageData(fetched)}';
  if ([preloadUrl, load, download, mount, unpack].some((anchor) => glue.split(anchor).length !== 2)) {
    throw new Error('Unexpected Emscripten preload loader glue');
  }
  // The compiler resolves its default data URL relative to the page. Keep the file beside the engine.
  const engineUrl = threads ? '_scriptName || self.location.href' : 'import.meta.url';
  const fallback = `:new URL(REMOTE_PACKAGE_BASE,${engineUrl}).href;`;
  // The download can fail before preRun observes it. preRun does not wait for async callbacks.
  const mountWithFailure = `function runWithFS(Module) {
  ogmMountPreload(Module).catch(error => readyPromiseReject(error));
}
async function ogmMountPreload(Module){`;
  return glue
    .replace(preloadUrl, preloadUrl.replace(':REMOTE_PACKAGE_BASE;', fallback))
    .replace(load, 'function loadPackage(metadata){')
    .replace(download, `${download};fetchPromise.catch(()=>{});`)
    .replace(mount, mountWithFailure)
    .replace(unpack, `await ${unpack}`);
}

async function build(args) {
  const { values, positionals } = parseArgs({
    args,
    options: { out: { type: 'string' }, data: { type: 'string' }, threads: { type: 'boolean', default: false } },
    allowPositionals: true,
  });
  if (!values.out || !positionals.length || positionals.some((path) => !inputExtensions.has(extname(path)))) {
    throw new Error('Usage: build-browser-wasm.mjs --out <new-directory> [--data <path>] [--threads] <source-or-object>...');
  }

  const sources = positionals.map((path) => resolve(path));
  const output = resolve(values.out);
  const data = values.data === undefined ? undefined : resolve(values.data).replaceAll('@', '@@');
  const threads = values.threads;
  const script = threads ? 'engine.js' : 'engine.mjs';
  const env = { ...inheritedEnv };
  delete env.EMCC_CFLAGS;
  const version = execFileSync('emcc', ['--version'], { env, encoding: 'utf8' }).split('\n')[0];
  if (version?.match(/\) (\d+\.\d+\.\d+) \(/)?.[1] !== EMSCRIPTEN_VERSION) {
    throw new Error(`Activate Emscripten ${EMSCRIPTEN_VERSION} before building browser Wasm`);
  }

  const flags = [
    '-O2',
    '-sDYNAMIC_EXECUTION=0',
    '-sMODULARIZE=1',
    ...(threads ? ['-sEXPORT_NAME=OgmWasmEngine'] : ['-sEXPORT_ES6=1']),
    '-sINVOKE_RUN=0',
    '-sMIN_SAFARI_VERSION=160400',
    ...Object.values(requiredFeatures),
    ...(threads ? ['-pthread', '-sPTHREAD_POOL_SIZE=2', '-sPTHREAD_POOL_SIZE_STRICT=2'] : []),
    ...(data ? ['--preload-file', `${data}@/game-data`, '-sEXPORTED_RUNTIME_METHODS=callMain,FS'] : ['-sEXPORTED_RUNTIME_METHODS=callMain']),
    '-sENVIRONMENT=web,worker',
  ];

  // The caller stages only a completed output directory. mkdir refuses any previous build.
  await mkdir(output);
  try {
    execFileSync('emcc', [...sources, ...flags, '-o', script], { cwd: output, env, stdio: 'inherit' });
    if (threads || data) {
      const path = join(output, script);
      let glue = await readFile(path, 'utf8');
      if (threads) glue = patchPthreadWorker(glue);
      if (data) glue = patchPreloadLoader(glue, threads);
      await writeFile(path, glue);
    }
    const sidecars = data ? ['engine.wasm', 'engine.data'] : ['engine.wasm'];
    for (const name of sidecars) {
      const path = join(output, name);
      const { size } = await stat(path);
      await pipeline(
        createReadStream(path),
        createBrotliCompress({
          params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: size },
        }),
        createWriteStream(`${path}.br`, { flags: 'wx' }),
      );
    }
    const runtime = { family: 'emscripten', features: Object.keys(requiredFeatures), threads };
    await writeFile(join(output, 'wasm-runtime.json'), `${JSON.stringify(runtime, null, 2)}\n`);
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

try {
  await build(process.argv.slice(2));
} catch (error) {
  reportError(error.message);
  process.exitCode = 1;
}
