import { createHash } from 'node:crypto';
import { link, mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { pakPathSchema } from '@ogm/contracts/handheld';
import { Header } from 'tar';

const BLOCK = 512;
const USTAR = 'ustar\0' + '00';

export type TarMember = { path: string; bytes: Buffer };

function padding(size: number): number {
  return (BLOCK - (size % BLOCK)) % BLOCK;
}

function validatePath(path: string): void {
  if (!pakPathSchema.safeParse(path).success) throw new Error(`Invalid pak path: ${path}`);
}

/** Write a regular-file-only ustar archive and publish it after all bytes have been written. */
export async function writeTar(file: string, members: readonly TarMember[]) {
  const temp = await mkdtemp(join(dirname(file), '.ogmpak-'));
  const partial = join(temp, 'archive');
  try {
    const hash = createHash('sha256');
    const handle = await open(partial, 'wx');
    let archiveBytes = 0;
    try {
      for (const { path, bytes } of members) {
        validatePath(path);
        const header = new Header({
          path,
          type: 'File',
          mode: 0o644,
          uid: 0,
          gid: 0,
          size: bytes.length,
          mtime: new Date(0),
        });
        const block = Buffer.alloc(BLOCK);
        if (header.encode(block) || block.toString('ascii', 257, 265) !== USTAR) {
          throw new Error(`Pak path cannot be represented in ustar: ${path}`);
        }
        for (const part of [block, bytes, Buffer.alloc(padding(bytes.length))]) {
          await handle.writeFile(part);
          hash.update(part);
          archiveBytes += part.length;
        }
      }
      const end = Buffer.alloc(BLOCK * 2);
      await handle.writeFile(end);
      hash.update(end);
      archiveBytes += end.length;
    } finally {
      await handle.close();
    }
    await link(partial, file);
    return { sha256: hash.digest('hex'), size: archiveBytes };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function readExact(handle: FileHandle, length: number, position: number): Promise<Buffer> {
  const data = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(data, offset, length - offset, position + offset);
    if (!bytesRead) throw new Error('Truncated pak archive');
    offset += bytesRead;
  }
  return data;
}

/** Read one checked regular ustar member at a time. The caller supplies the total data budget. */
export async function* readTar(
  file: string,
  dataLimit: number,
  onBytes?: (bytes: Buffer) => void,
): AsyncGenerator<TarMember> {
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Pak archive must be a regular file');
    let position = 0;
    const next = async (length: number) => {
      const bytes = await readExact(handle, length, position);
      position += length;
      onBytes?.(bytes);
      return bytes;
    };
    let remaining = dataLimit;
    while (position < stat.size) {
      const block = await next(BLOCK);
      const header = new Header(block);
      if (header.nullBlock) {
        const last = await next(BLOCK);
        if (last.some((value) => value !== 0) || position !== stat.size) {
          throw new Error('Pak archive has an invalid end record');
        }
        return;
      }
      if (!header.cksumValid || block.toString('ascii', 257, 265) !== USTAR || header.type !== 'File') {
        throw new Error('Invalid regular-file ustar header in pak archive');
      }
      const { path, size } = header;
      if (path === undefined || size === undefined || !Number.isSafeInteger(size) || size < 0 || size > remaining) {
        throw new Error(`Invalid pak member size: ${path ?? '<missing path>'}`);
      }
      validatePath(path);
      const pad = padding(size);
      if (position + size + pad > stat.size) throw new Error(`Truncated pak member: ${path}`);
      const bytes = await next(size);
      const paddingBytes = await next(pad);
      if (paddingBytes.some((value) => value !== 0)) throw new Error(`Nonzero pak padding: ${path}`);
      remaining -= size;
      yield { path, bytes };
    }
    throw new Error('Pak archive is missing its end records');
  } finally {
    await handle.close();
  }
}
