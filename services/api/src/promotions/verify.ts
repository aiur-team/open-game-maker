import { createHash, randomInt } from 'node:crypto';

import { OBJECT_KEY, type CdnManifest } from '@ogm/asset-cdn';

/** Objects HEAD-checked per promotion: all of them up to this count, else this many picked at random. */
export const HEAD_SAMPLE = 32;
const MANIFEST_MAX_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export class NotVerified extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'NotVerified';
  }
}

/**
 * Fetches the manifest from the CDN, checks its bytes hash to `manifestSha` and its shape, then HEADs a sample of its
 * objects next to it and checks each answers 200 with the recorded size. Throws NotVerified on any miss.
 */
export async function verifyManifest(manifestUrl: string, manifestSha: string): Promise<CdnManifest> {
  const response = await fetch(manifestUrl, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(
    () => null,
  );
  if (response?.status !== 200) throw new NotVerified('manifest_unreachable');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MANIFEST_MAX_BYTES) throw new NotVerified('manifest_too_large');
  if (createHash('sha256').update(bytes).digest('hex') !== manifestSha) throw new NotVerified('manifest_hash_mismatch');
  const manifest = parseManifest(bytes);
  const entries = [...new Map(manifest.entries.map((entry) => [entry.key, entry])).values()];
  for (const entry of sample(entries)) {
    const head = await fetch(new URL(entry.key, manifestUrl), {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
    if (head?.status !== 200) throw new NotVerified(`object_missing:${entry.key}`);
    const length = head.headers.get('content-length');
    if (length !== null && Number(length) !== entry.size) throw new NotVerified(`object_size_mismatch:${entry.key}`);
  }
  return manifest;
}

function parseManifest(bytes: Buffer): CdnManifest {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new NotVerified('manifest_invalid');
  }
  const manifest = value as Partial<CdnManifest> | null;
  const valid =
    manifest?.version === 1 &&
    Array.isArray(manifest.entries) &&
    manifest.entries.every(
      (entry) =>
        typeof entry?.path === 'string' &&
        typeof entry.sha256 === 'string' &&
        Number.isSafeInteger(entry.size) &&
        entry.size >= 0 &&
        typeof entry.key === 'string' &&
        OBJECT_KEY.exec(entry.key)?.[1] === entry.sha256,
    );
  if (!valid) throw new NotVerified('manifest_invalid');
  return manifest as CdnManifest;
}

function sample<T>(items: readonly T[]): T[] {
  const pool = [...items];
  if (pool.length <= HEAD_SAMPLE) return pool;
  // Partial Fisher-Yates: the first HEAD_SAMPLE slots end up a uniform random pick.
  for (let index = 0; index < HEAD_SAMPLE; index++) {
    const pick = randomInt(index, pool.length);
    [pool[index], pool[pick]] = [pool[pick]!, pool[index]!];
  }
  return pool.slice(0, HEAD_SAMPLE);
}
