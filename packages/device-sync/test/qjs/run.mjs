import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { getQuickJS } from 'quickjs-emscripten';

const root = new URL('../../', import.meta.url);
const bundle = (entry, format) =>
  build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [entry],
    format,
    platform: 'browser',
    target: 'es2020',
    bundle: true,
    minify: true,
    metafile: true,
    write: false,
  });
const device = await bundle('src/device.ts', 'esm');
const deviceBytes = device.outputFiles[0].contents.byteLength;
assert(deviceBytes <= 80_000, `Device bundle is ${deviceBytes} bytes`);
assert(
  !Object.keys(device.metafile.inputs).some((name) => /(?:^|[/+])zod(?:[/@]|$)/.test(name)),
  'Device bundle included Zod',
);
await bundle('src/index.ts', 'esm');

const vectors = await Promise.all(
  ['arrays', 'french', 'structures', 'unicode', 'values', 'weird'].map((name) =>
    Promise.all(['input', 'output'].map((side) => readFile(new URL(`test/jcs/${side}/${name}.txt`, root), 'utf8'))),
  ),
);
const scenario = await bundle('test/qjs/selftest.ts', 'iife');
assert(
  !Object.keys(scenario.metafile.inputs).some((name) => /(?:^|[/+])zod(?:[/@]|$)/.test(name)),
  'QuickJS device and score QR bundle included Zod',
);
const quickjs = await getQuickJS();
const context = quickjs.newContext();
try {
  const input = context.newString(JSON.stringify(vectors));
  context.setProp(context.global, 'hx29Vectors', input);
  input.dispose();
  const run = context.evalCode(scenario.outputFiles[0].text);
  if (run.error) {
    const error = context.dump(run.error);
    run.error.dispose();
    throw new Error(`QuickJS device test failed: ${JSON.stringify(error)}`);
  }
  run.value.dispose();
  const handle = context.getProp(context.global, 'hx29Result');
  const result = context.dump(handle);
  handle.dispose();
  assert.equal(result.ok, true);
  console.log(JSON.stringify({ ...result, deviceBytes }));
} finally {
  context.dispose();
}
