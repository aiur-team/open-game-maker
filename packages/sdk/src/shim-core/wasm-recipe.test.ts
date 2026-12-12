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
  const preload = 'var REMOTE_PACKAGE_NAME=Module["locateFile"]?Module["locateFile"](REMOTE_PACKAGE_BASE,""):REMOTE_PACKAGE_BASE;';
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
