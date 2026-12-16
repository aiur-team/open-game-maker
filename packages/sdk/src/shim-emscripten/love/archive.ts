import { hash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { strToU8, zipSync } from 'fflate';

import type { ShimStagePinsV1 } from '../../shim-core/stage.js';
import { PREBUILT_MAX_PAYLOAD_BYTES } from '../config.js';

type Entry = { path: string; bytes: Uint8Array };
const reserved = new Set(['game-main.lua', 'game-conf.lua', 'ogm-boot']);

async function gameFiles(
  root: string,
  directory: string,
  expected: Map<string, string>,
  prefix = '',
  budget = { bytes: PREBUILT_MAX_PAYLOAD_BYTES, entries: 4096 },
): Promise<Entry[]> {
  if (prefix.split('/').length > 64) throw new Error('LÖVE input directory is too deep');
  const absolute = join(root, directory, prefix);
  if ((await realpath(absolute)) !== absolute || !(await lstat(absolute)).isDirectory()) {
    throw new Error(`LÖVE input requires a plain directory: ${directory}/${prefix}`);
  }
  const entries: Entry[] = [];
  for await (const item of await opendir(absolute)) {
    if (--budget.entries < 0) throw new Error('LÖVE inputs exceed the file or byte limit');
    const relative = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.name === '.' || item.name === '..' || item.name.includes('\\') || item.name.includes('\0')) {
      throw new Error(`Unsafe LÖVE input path: ${relative}`);
    }
    if (!prefix && reserved.has(item.name)) throw new Error(`Reserved LÖVE boot path: ${relative}`);
    if (item.isDirectory()) entries.push(...(await gameFiles(root, directory, expected, relative, budget)));
    else if (item.isFile()) {
      const digest = expected.get(`${directory}/${relative}`);
      if (!digest) throw new Error(`Unpinned LÖVE input: ${relative}`);
      const handle = await open(join(absolute, item.name), constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > budget.bytes) throw new Error('LÖVE inputs exceed the file or byte limit');
        budget.bytes -= info.size;
        const bytes = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < bytes.length) {
          const result = await handle.read(bytes, offset, bytes.length - offset, offset);
          if (!result.bytesRead) throw new Error(`LÖVE input changed while reading: ${relative}`);
          offset += result.bytesRead;
        }
        const extra = Buffer.alloc(1);
        if ((await handle.read(extra, 0, 1, offset)).bytesRead)
          throw new Error(`LÖVE input changed while reading: ${relative}`);
        if (hash('sha256', bytes, 'hex') !== digest) throw new Error(`LÖVE input digest differs: ${relative}`);
        entries.push({ path: relative, bytes });
      } finally {
        await handle.close();
      }
    } else throw new Error(`LÖVE input is not a regular file: ${relative}`);
  }
  return entries;
}

/** Package only the pinned files, with stable names, order and timestamps. */
export async function buildLoveArchive(
  root: string,
  gameDir: string,
  revision: string,
  pins: ShimStagePinsV1,
  boot: Record<string, string>,
): Promise<Uint8Array> {
  if (pins.upstreamVersion !== revision) throw new Error('LÖVE game revision does not match its pin');
  const expected = new Map(pins.inputs.map(({ path, sha256 }) => [path, sha256]));
  if (expected.size !== pins.inputs.length) throw new Error('Duplicate LÖVE input pin');
  const files = await gameFiles(root, gameDir, expected);
  if (!files.some(({ path }) => path === 'main.lua')) throw new Error('LÖVE game requires main.lua');
  if (files.length !== expected.size) throw new Error('LÖVE game contains unpinned or missing files');
  const entries: Entry[] = files.map(({ path, bytes }) => ({
    path: path === 'main.lua' ? 'game-main.lua' : path === 'conf.lua' ? 'game-conf.lua' : path,
    bytes,
  }));
  entries.push(...Object.entries(boot).map(([path, text]) => ({ path, bytes: strToU8(text) })));
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // fflate serializes local time, so construct the same local calendar date in every timezone.
  const archive = zipSync(Object.fromEntries(entries.map(({ path, bytes }) => [path, bytes])), {
    level: 0,
    mtime: new Date(1980, 0, 1),
  });
  if (archive.byteLength > PREBUILT_MAX_PAYLOAD_BYTES) throw new Error('LÖVE archive exceeds the byte limit');
  return archive;
}
