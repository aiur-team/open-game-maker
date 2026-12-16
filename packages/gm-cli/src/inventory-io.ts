import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { open } from 'node:fs/promises';

import { MAX_LIBRARY_INVENTORY_BYTES } from '@ogm/asset-cards';

const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const CHUNK = 64 * 1024;

function oversized(): Error {
  return new Error(`asset inventory exceeds ${MAX_LIBRARY_INVENTORY_BYTES / (1024 * 1024)} MiB`);
}

/** Read at most the inventory limit plus one byte, even if the file grows after stat. */
export async function readInventoryText(path: string): Promise<string> {
  const file = await open(path, READ_FLAGS);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error('must be a regular file');
    if (info.size > MAX_LIBRARY_INVENTORY_BYTES) throw oversized();
    const buffer = Buffer.allocUnsafe(CHUNK);
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const length = Math.min(buffer.length, MAX_LIBRARY_INVENTORY_BYTES - total + 1);
      const { bytesRead } = await file.read(buffer, 0, length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > MAX_LIBRARY_INVENTORY_BYTES) throw oversized();
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total).toString('utf8');
  } finally {
    await file.close();
  }
}

/** Stage from an opened descriptor and publish only a complete bounded copy. */
export function copyInventory(source: string, target: string): void {
  const input = openSync(source, READ_FLAGS);
  let output: number | undefined;
  let temporary: string | undefined;
  try {
    const info = fstatSync(input);
    if (!info.isFile() || info.nlink !== 1) throw new Error('asset inventory must be a regular file');
    if (info.size > MAX_LIBRARY_INVENTORY_BYTES) throw oversized();
    temporary = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    output = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    const buffer = Buffer.allocUnsafe(CHUNK);
    let total = 0;
    while (true) {
      const length = Math.min(buffer.length, MAX_LIBRARY_INVENTORY_BYTES - total + 1);
      const bytes = readSync(input, buffer, 0, length, null);
      if (!bytes) break;
      total += bytes;
      if (total > MAX_LIBRARY_INVENTORY_BYTES) throw oversized();
      for (let written = 0; written < bytes;) {
        const count = writeSync(output, buffer, written, bytes - written);
        if (count <= 0) throw new Error('could not write asset inventory');
        written += count;
      }
    }
    fchmodSync(output, info.mode & 0o777);
    closeSync(output);
    output = undefined;
    renameSync(temporary, target);
    temporary = undefined;
  } finally {
    try {
      if (output !== undefined) closeSync(output);
    } finally {
      try {
        closeSync(input);
      } finally {
        if (temporary) rmSync(temporary, { force: true });
      }
    }
  }
}
