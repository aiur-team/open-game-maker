import { createHash } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
import { stat } from 'node:fs/promises';

const cache = new Map<string, string>();
const pending = new Map<string, { fingerprint: string; result: Promise<boolean> }>();
const MAX_FILES = 1024;

function fingerprint(info: Stats, expected: string): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}:${expected}`;
}

// A content-addressed name is not proof of its bytes. Check once per file identity before allowing private caching.
export async function isVerifiedAsset(file: string, expected: string): Promise<boolean> {
  try {
    const before = await stat(file);
    if (!before.isFile()) return false;
    const key = fingerprint(before, expected);
    if (cache.get(file) === key) return true;
    const existing = pending.get(file);
    if (existing?.fingerprint === key) return existing.result;
    const result = verify(file, expected, key);
    pending.set(file, { fingerprint: key, result });
    try {
      return await result;
    } finally {
      if (pending.get(file)?.result === result) pending.delete(file);
    }
  } catch {
    return false;
  }
}

async function verify(file: string, expected: string, key: string): Promise<boolean> {
  try {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    if (fingerprint(await stat(file), expected) !== key || hash.digest('hex') !== expected) return false;
    if (!cache.has(file) && cache.size >= MAX_FILES) cache.delete(cache.keys().next().value!);
    cache.set(file, key);
    return true;
  } catch {
    return false;
  }
}
