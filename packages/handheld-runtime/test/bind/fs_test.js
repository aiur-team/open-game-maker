const { fs, sys } = ogm;
const root = sys.env('OGM_ROOT');
const app = sys.env('OGM_APP');
const run = sys.env('OGM_RUN');
const saves = `${root}/data/saves`;
const slot = `${saves}/slot.json`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function expectOutside(callback) {
  try {
    callback();
  } catch (error) {
    check(
      error instanceof RangeError && error.message === 'path outside OGM roots',
      `Expected scoped path error, got ${error}`,
    );
    return;
  }
  throw new Error('Path escaped its OGM root');
}

check(fs.stat(root).isDir && fs.free(root) > 0, 'root directory');
check(fs.stat(saves) === null && fs.readText(slot) === null, 'missing paths');
check(fs.readBytes(slot) === null && fs.list(saves).length === 0, 'missing file and directory');
fs.mkdirp(saves);
fs.mkdirp(saves);
fs.writeAtomic(slot, 'A', { backup: true });
fs.append(`${slot}.tmp`, 'stale temp');
fs.writeAtomic(slot, 'B', { backup: true });
check(fs.readText(slot) === 'B' && fs.readText(`${slot}.bak`) === 'A', 'atomic backup');
check(fs.stat(`${slot}.tmp`) === null, 'temp cleanup');

const bytes = new Uint8Array([0, 128, 255, 4]);
fs.writeAtomic(`${saves}/bytes`, bytes.subarray(1));
check(fs.stat(`${saves}/bytes`).size === 3, 'binary write view');
check(String(new Uint8Array(fs.readBytes(`${saves}/bytes`, 1, 1))) === '255', 'binary range');
check(fs.readBytes(`${saves}/bytes`, 20).byteLength === 0, 'past EOF');

fs.writeAtomic(`${app}/value`, 'App ✓');
fs.append(`${run}/log`, 'line 1\n');
fs.append(`${run}/log`, 'line 2\n');
check(fs.readText(`${app}/value`) === 'App ✓', 'app root and UTF-8');
check(fs.readText(`${run}/log`) === 'line 1\nline 2\n', 'append at run root');
fs.rename(`${saves}/bytes`, `${saves}/alpha`);
check(fs.list(saves).join(',') === 'alpha,slot.json,slot.json.bak', 'sorted directory listing');
fs.remove(`${saves}/alpha`);
check(fs.stat(`${saves}/alpha`) === null, 'remove file');
fs.remove(`${root}/data`, { recursive: true });
check(fs.stat(saves) === null, 'remove directory');

const large = `${root}/large.bin`;
check(fs.stat(large).size === 3 * 1024 * 1024, 'hash fixture size');
check(fs.sha256(large) === sys.env('OGM_FS_TEST_SHA256'), 'streaming SHA-256');

expectOutside(() => fs.readText(`${root}-outside/untouched.txt`));
expectOutside(() => fs.readText(`${root}/../root-outside/untouched.txt`));
expectOutside(() => fs.writeAtomic(`${root}/file-link\0ignored`, 'change'));
expectOutside(() => fs.readBytes(`${root}/file-link`));
expectOutside(() => fs.mkdirp(`${root}/directory-link/escape`));
expectOutside(() => fs.remove(`${root}/directory-link`, { recursive: true }));
expectOutside(() => fs.rename(large, `${root}-outside/untouched.txt`));
expectOutside(() => fs.remove(root, { recursive: true }));

fs.remove(`${root}/prune`, { recursive: true });
check(fs.stat(`${root}/prune`) === null, 'recursive cleanup skips link targets');
