import { lstat, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';

import { UI_LIBRARY_LOCK_FILE } from '@ogm/contracts';

import { BadArchive } from '../builds/untar.js';

/** What a finished web game is made of. */
const TYPES = new Set(
  `.html .js .mjs .css .json .map .txt .md .xml .csv .webmanifest .wasm .data .pck .bin .dat
   .png .jpg .jpeg .webp .avif .gif .svg .ico .ktx .ktx2 .basis .hdr .exr
   .mp3 .ogg .wav .m4a .aac .opus .flac .mp4 .webm .vtt
   .glb .gltf .woff .woff2 .ttf .otf .fnt .atlas .tmx .tsx .tmj .tsj .efk .efkefc
   .glsl .vert .frag .wgsl`.split(/\s+/u),
);
/** Text files in which the build store can look for the names of all the others. */
const SCRIPTS = new Set(['.html', '.js', '.mjs', '.css', '.svg']);
/**
 * Bytes of those files times the number of all files. Such a search blocks the process that serves the app, for about 30
 * seconds at this limit: 10 MB of text beside 2,000 files.
 */
export const SCAN_LIMIT = 20e9;
const NAMED = new Set(['LICENSE', 'LICENCE', 'NOTICE', 'CREDITS']);
const SEGMENT = /^[^.\p{C}<>:"|?*\\][^\p{C}<>:"|?*\\]*$/u;

/**
 * Refuses files that no finished game has. Hidden ones are refused whatever they hold: the licence check starts in this
 * folder, and tools take settings from hidden files (`.git`, `.npmrc`) that can name commands to run.
 */
export async function checkUploadedFiles(root: string, scanLimit = SCAN_LIMIT): Promise<void> {
  let files = 0;
  let scriptBytes = 0;
  const look = async (folder: string): Promise<void> => {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isFile()) {
        files += 1;
        if (SCRIPTS.has(extname(entry.name).toLowerCase()))
          scriptBytes += (await lstat(join(root, folder, entry.name))).size;
      }
      if (path === UI_LIBRARY_LOCK_FILE && entry.isFile()) continue;
      if (!SEGMENT.test(entry.name) || entry.name === 'node_modules')
        throw new BadArchive(`file_not_allowed: ${JSON.stringify(path.slice(0, 200))}`);
      if (entry.isDirectory()) await look(path);
      else if (!entry.isFile() || !(TYPES.has(extname(entry.name).toLowerCase()) || NAMED.has(entry.name)))
        throw new BadArchive(`file_type_not_allowed: ${JSON.stringify(path.slice(0, 200))}`);
    }
  };
  await look('');
  if (scriptBytes * files > scanLimit)
    throw new BadArchive(
      `scripts_too_large: ${(scriptBytes / 1e6).toFixed(1)} MB of scripts, pages and styles beside ${files} files is more than the app can check; make the scripts smaller or pack small files together`,
    );
}
