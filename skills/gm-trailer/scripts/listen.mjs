#!/usr/bin/env node
/**
 * Listen to a finished trailer with the check `gm trailer --check` uses, for selfcheck.py:
 *
 *   node listen.mjs trailer.mp4 <song file>...
 *
 * Prints a JSON list of failures. Finds @ogm/gm-verify in the game's dependencies, or in this core checkout.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [video, ...songs] = process.argv.slice(2).map((path) => resolve(path));
if (!video || !songs.length) {
  console.error('usage: listen.mjs <trailer.mp4> <song file>...');
  process.exit(2);
}
const require = createRequire(join(process.cwd(), 'noop.js'));
const here = dirname(fileURLToPath(import.meta.url));
const verify = [
  () => require('@ogm/gm-verify'),
  () => createRequire(require.resolve('@ogm/gm-cli'))('@ogm/gm-verify'),
  () => require(join(here, '../../../packages/gm-verify/dist/index.js')),
].reduce((found, load) => {
  if (found) return found;
  try {
    return load();
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
}, undefined);
if (!verify) {
  console.error('@ogm/gm-verify is required to listen to a trailer; run this in the game or a built core checkout');
  process.exit(2);
}
const record = JSON.parse(readFileSync(`${video.slice(0, -extname(video).length)}.music.json`, 'utf8'));
const find = (sha256) => songs.find((song) => verify.sha256Of(song) === sha256);
console.log(
  JSON.stringify(verify.checkTrailerMusic(video, verify.sha256Of(video), record.segments.at(-1).end, find)),
);
