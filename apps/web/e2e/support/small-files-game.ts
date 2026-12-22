/** A build as `gm publish` uploads it (the API lists its files and hashes), with the shape that made game opens slow: a script, its lists, and many small pictures and sounds. */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SMALL_FILES = 48;

/** Bytes no compression helps with, the same on every run. */
function noise(seed: string, size: number): Buffer {
  const blocks = Array.from({ length: Math.ceil(size / 32) }, (_, index) =>
    createHash('sha256').update(`${seed}-${index}`).digest(),
  );
  return Buffer.concat(blocks).subarray(0, size);
}

export function writeSmallFilesGame() {
  const directory = mkdtempSync(join(tmpdir(), 'ogm-small-files-game-'));
  mkdirSync(join(directory, 'assets'));
  mkdirSync(join(directory, 'media'));
  cpSync(fileURLToPath(new URL('../fixtures/bridge-game/design', import.meta.url)), join(directory, 'design'), {
    recursive: true,
  });
  const files = Array.from({ length: SMALL_FILES }, (_, index) => {
    const path = `media/part-${index}.${index % 3 ? 'webp' : 'mp3'}`;
    return { path, bytes: noise(path, 12_000 + index * 500) };
  });
  // Three parts of the game use the first picture: at once, and again after everything has loaded.
  const script = `const paths = ${JSON.stringify(files.map(({ path }) => path))};
const sizeOf = async (path) => (await (await fetch('./' + path)).arrayBuffer()).byteLength;
const sizes = await Promise.all([paths[0], ...paths].map(sizeOf));
sizes.push(await sizeOf(paths[0]));
globalThis.loadedBytes = sizes.reduce((sum, size) => sum + size, 0);
/* ${'the same words again and again '.repeat(10_000)} */
`;
  files.push({ path: 'assets/game.js', bytes: Buffer.from(script) });
  for (const { path, bytes } of files) writeFileSync(join(directory, path), bytes);
  writeFileSync(
    join(directory, 'index.html'),
    '<!doctype html><title>Small files</title><script type="module" src="./assets/game.js"></script>',
  );
  const media = files.slice(0, SMALL_FILES).map(({ bytes }) => bytes.byteLength);
  return {
    directory,
    smallFiles: SMALL_FILES,
    scriptBytes: script.length,
    /** What the game reports once it has everything, the first picture three times. */
    loadedBytes: media.reduce((sum, size) => sum + size, 0) + 2 * media[0]!,
    remove: () => rmSync(directory, { recursive: true, force: true }),
  };
}
