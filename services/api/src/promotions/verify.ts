import { createHash, randomInt } from 'node:crypto';

import { OBJECT_KEY, type CdnManifest, type FrameList } from '@ogm/asset-cdn';

import { signPlayToken } from '../play-tokens/token.js';

/** Files HEAD-checked per promotion: all of them up to this count, else this many picked at random. */
export const HEAD_SAMPLE = 32;
const TIMEOUT_MS = 15_000;

export class NotVerified extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'NotVerified';
  }
}

/**
 * Asks the games Worker for the build the way a player's app does: its file list, which publish uploads last, and a
 * sample of the files that the list names, each with its size. Throws NotVerified on any miss.
 */
export async function verifyOnWorker(
  gamesOrigin: string,
  secret: string,
  build: { gameId: string; buildId: string },
): Promise<void> {
  const { token } = signPlayToken(secret, { ...build, userId: 'promotion' }, Math.floor(Date.now() / 1000));
  const root = `${gamesOrigin.replace(/\/+$/u, '')}/g/${build.gameId}/${build.buildId}/`;
  const read = (name: string, method: 'GET' | 'HEAD') =>
    fetch(`${root}${name}?t=${token}`, {
      method,
      // Compressed on the way, a file would answer with another length.
      headers: { 'accept-encoding': 'identity' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
  const list = await read('files.json', 'GET');
  if (list?.status !== 200) throw new NotVerified(`build_not_on_worker:${list?.status ?? 'no_answer'}`);
  const { files } = ((await list.json().catch(() => null)) ?? {}) as Partial<FrameList>;
  const sizes = new Map(Object.values(files ?? {}).map(({ key, bytes }) => [key, bytes]));
  if (!sizes.size) throw new NotVerified('file_list_invalid');
  for (const [key, bytes] of sample([...sizes])) {
    const head = OBJECT_KEY.test(key) ? await read(key, 'HEAD') : null;
    if (head?.status !== 200) throw new NotVerified(`object_missing:${key}`);
    const length = head.headers.get('content-length');
    if (length !== null && Number(length) !== bytes) throw new NotVerified(`object_size_mismatch:${key}`);
  }
}

/** The manifest the studio sent, which must be the one its hash names. */
export function checkedManifest(text: string, sha256: string): CdnManifest {
  if (createHash('sha256').update(text).digest('hex') !== sha256) throw new NotVerified('manifest_hash_mismatch');
  let value: unknown;
  try {
    value = JSON.parse(text);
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
