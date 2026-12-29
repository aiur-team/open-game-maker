import { posix } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { gzipSync } from 'fflate';

import { ReleaseError } from './graph.js';

const BLOCK = 512;
/** npm's and pnpm's fixed entry time, 1985-10-26T08:15:00Z. */
const MTIME = 499_162_500;

export type ArchiveEntry = { path: string; data: Uint8Array };
type Entry = ArchiveEntry;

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

export function readTar(tar: Buffer): Entry[] {
  const entries: Entry[] = [];
  let path: string | undefined;
  for (let at = 0; at + BLOCK <= tar.length;) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = Number.parseInt(text(header, 124, 12).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || at + BLOCK + size > tar.length)
      throw new ReleaseError('the packed archive is truncated');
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
      data,
    });
    path = undefined;
  }
  return entries;
}

function octal(block: Buffer, value: number, start: number, length: number): void {
  block.write(`${value.toString(8).padStart(length - 1, '0')}\0`, start, length, 'ascii');
}

/** One ustar header block with every field but name, prefix, type, mode and size fixed. */
function block(name: string, prefix: string, type: string, mode: number, size: number): Buffer {
  const header = Buffer.alloc(BLOCK);
  header.write(name, 0, 100);
  octal(header, mode, 100, 8);
  octal(header, 0, 108, 8);
  octal(header, 0, 116, 8);
  octal(header, size, 124, 12);
  octal(header, MTIME, 136, 12);
  header.write(' '.repeat(8), 148, 'ascii');
  header.write(type, 156, 'ascii');
  header.write('ustar\u000000', 257, 'ascii');
  header.write(prefix, 345, 155);
  octal(
    header,
    header.reduce((sum, byte) => sum + byte, 0),
    148,
    7,
  );
  return header;
}

const padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

/** The entry's header: plain ustar when the path fits the name and prefix fields, else a pax path record first. */
function header({ path, data }: Entry, executable: boolean): Buffer {
  const mode = executable ? 0o755 : 0o644;
  if (Buffer.byteLength(path) <= 100) return block(path, '', '0', mode, data.length);
  const cut = [...path.matchAll(/\//gu)]
    .map((match) => match.index)
    .find((index) => Buffer.byteLength(path.slice(0, index)) <= 155 && Buffer.byteLength(path.slice(index + 1)) <= 100);
  if (cut !== undefined) return block(path.slice(cut + 1), path.slice(0, cut), '0', mode, data.length);
  // A pax record is "<length> path=<path>\n", where the length counts its own digits.
  const body = ` path=${path}\n`;
  let size = Buffer.byteLength(body);
  while (String(size).length + Buffer.byteLength(body) !== size) size = String(size).length + Buffer.byteLength(body);
  const record = Buffer.from(`${size}${body}`);
  return Buffer.concat([
    block('PaxHeader', '', 'x', 0o644, record.length),
    record,
    padding(record.length),
    block('PaxHeader/long-path', '', '0', mode, data.length),
  ]);
}

/**
 * The paths package.json's `bin` names. Only these get 0755: exec bits on disk vary with the checkout, umask and build.
 */
function binPaths(entries: Entry[]): Set<string> {
  const manifest = entries.find((entry) => entry.path === 'package/package.json');
  const bin = manifest && (JSON.parse(Buffer.from(manifest.data).toString('utf8')) as { bin?: unknown }).bin;
  const targets = typeof bin === 'string' ? [bin] : typeof bin === 'object' && bin !== null ? Object.values(bin) : [];
  return new Set(targets.filter((target) => typeof target === 'string').map((target) => posix.join('package', target)));
}

/**
 * Re-packs a gzipped package archive so the same files give the same bytes on every machine.
 */
export function deterministicTarball(gz: Uint8Array): Uint8Array {
  return deterministicArchive(readTar(gunzipSync(gz)));
}

/**
 * A gzipped package archive whose bytes follow from its files alone: entries sorted by path, fixed owner and time, mode
 * 0755 for bin files and 0644 for the rest, and a gzip stream from a pure-JS deflate (Node's bundled zlib may compress
 * differently per build and CPU) with mtime 0, no file name and the Unix OS byte.
 */
export function deterministicArchive(files: readonly ArchiveEntry[]): Uint8Array {
  const entries = [...files].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const duplicate = entries.find((entry, index) => index > 0 && entry.path === entries[index - 1]?.path);
  if (duplicate) throw new ReleaseError(`the packed archive holds ${duplicate.path} twice`);
  const bins = binPaths(entries);
  const parts = entries.flatMap((entry) => [
    header(entry, bins.has(entry.path)),
    entry.data,
    padding(entry.data.length),
  ]);
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(BLOCK * 2)]), { level: 9, mtime: 0 });
}
