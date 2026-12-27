import { gunzipSync } from 'node:zlib';

import { gzipSync } from 'fflate';

import { ReleaseError } from './graph.js';

const BLOCK = 512;
/** npm's and pnpm's fixed entry time, 1985-10-26T08:15:00Z. */
const MTIME = 499_162_500;

type Entry = { path: string; executable: boolean; data: Uint8Array };

function text(block: Buffer, start: number, length: number): string {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.toString('utf8', 0, end < 0 ? length : end);
}

/** The `path` record of a pax extended header, if it has one. */
function paxPath(data: Buffer): string | undefined {
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    const length = Number.parseInt(data.toString('ascii', at, space), 10);
    if (space < 0 || !Number.isSafeInteger(length) || length <= 0) throw new ReleaseError('malformed pax header');
    const record = data.toString('utf8', space + 1, at + length - 1);
    if (record.startsWith('path=')) return record.slice('path='.length);
    at += length;
  }
  return undefined;
}

function readTar(tar: Buffer): Entry[] {
  const entries: Entry[] = [];
  let path: string | undefined;
  for (let at = 0; at + BLOCK <= tar.length;) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = Number.parseInt(text(header, 124, 12).trim() || '0', 8);
    const data = tar.subarray(at + BLOCK, at + BLOCK + size);
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    const type = text(header, 156, 1);
    if (type === 'x') {
      path = paxPath(data) ?? path;
      continue;
    }
    if (type !== '0' && type !== '') throw new ReleaseError(`the packed archive holds a non-file entry (type ${type})`);
    const prefix = text(header, 257, 5) === 'ustar' ? text(header, 345, 155) : '';
    const name = text(header, 0, 100);
    entries.push({
      path: path ?? (prefix ? `${prefix}/${name}` : name),
      executable: (Number.parseInt(text(header, 100, 8), 8) & 0o111) !== 0,
      data,
    });
    path = undefined;
  }
  return entries;
}

function octal(block: Buffer, value: number, start: number, length: number): void {
  block.write(`${value.toString(8).padStart(length - 1, '0')}\0`, start, length, 'ascii');
}

/** A plain ustar header with every field but path, mode and size fixed. */
function header({ path, executable, data }: Entry): Buffer {
  let name = path;
  let prefix = '';
  if (Buffer.byteLength(path) > 100) {
    const cut = [...path.matchAll(/\//gu)]
      .map((match) => match.index)
      .find(
        (index) => Buffer.byteLength(path.slice(0, index)) <= 155 && Buffer.byteLength(path.slice(index + 1)) <= 100,
      );
    if (cut === undefined) throw new ReleaseError(`${path} is too long for a ustar archive`);
    [prefix, name] = [path.slice(0, cut), path.slice(cut + 1)];
  }
  const block = Buffer.alloc(BLOCK);
  block.write(name, 0, 100);
  octal(block, executable ? 0o755 : 0o644, 100, 8);
  octal(block, 0, 108, 8);
  octal(block, 0, 116, 8);
  octal(block, data.length, 124, 12);
  octal(block, MTIME, 136, 12);
  block.write(' '.repeat(8), 148, 'ascii');
  block.write('0', 156, 'ascii');
  block.write('ustar\u000000', 257, 'ascii');
  block.write(prefix, 345, 155);
  octal(
    block,
    block.reduce((sum, byte) => sum + byte, 0),
    148,
    7,
  );
  return block;
}

/**
 * Re-packs a gzipped package archive so the same files give the same bytes on every machine: entries sorted by path,
 * fixed owner, time and mode, and a gzip stream from a pure-JS deflate (Node's bundled zlib may compress differently
 * per build and CPU) with mtime 0, no file name and the Unix OS byte.
 */
export function deterministicTarball(gz: Uint8Array): Uint8Array {
  const entries = readTar(gunzipSync(gz)).sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const duplicate = entries.find((entry, index) => index > 0 && entry.path === entries[index - 1]?.path);
  if (duplicate) throw new ReleaseError(`the packed archive holds ${duplicate.path} twice`);
  const parts = entries.flatMap((entry) => [
    header(entry),
    entry.data,
    Buffer.alloc((BLOCK - (entry.data.length % BLOCK)) % BLOCK),
  ]);
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(BLOCK * 2)]), { level: 9, mtime: 0 });
}
