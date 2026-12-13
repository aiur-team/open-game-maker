import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { MINI_BUNDLE_MAX_BYTES } from '@ogm/contracts/handheld';

import { ZipReader } from '../assets-export/zip-read.js';
import { isFatPath, listLayoutFiles } from './layout.js';

/** Stage the Player package from its canonical ZIP or an equivalent extracted package directory. */
export async function stagePlayerPackage(source: string, out: string): Promise<string[]> {
  const folded = new Set<string>();
  let total = 0;
  const destination = async (path: string, size: number): Promise<string> => {
    const key = path.toLowerCase();
    if (!isFatPath(path) || folded.has(key)) throw new Error(`Invalid or duplicate Player package path: ${path}`);
    folded.add(key);
    total += size;
    if (total > MINI_BUNDLE_MAX_BYTES) throw new Error('Extracted Player package exceeds 24 MiB');
    const target = join(out, path);
    await mkdir(dirname(target), { recursive: true });
    return target;
  };

  if ((await stat(source)).isDirectory()) {
    const files = await listLayoutFiles(source);
    for (const path of files) {
      const file = join(source, path);
      await copyFile(file, await destination(path, (await stat(file)).size));
    }
    return files;
  }

  const reader = await ZipReader.open(source);
  try {
    for (const entry of reader.entries) {
      const type = (entry.mode ?? 0) & 0o170000;
      if (type !== 0 && type !== 0o100000) throw new Error(`Unsupported Player archive entry: ${entry.name}`);
      const target = await destination(entry.name, entry.size);
      let copied = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          copied += chunk.length;
          if (copied > entry.size) callback(new Error(`${entry.name} expands beyond its declared size`));
          else callback(null, chunk);
        },
      });
      await pipeline(
        await reader.stream(entry),
        counter,
        createWriteStream(target, { flags: 'wx', mode: (entry.mode ?? 0o644) & 0o777 }),
      );
      if (copied !== entry.size) throw new Error(`${entry.name} is shorter than its declared size`);
    }
    return reader.entries.map(({ name }) => name).sort();
  } finally {
    await reader.close();
  }
}
