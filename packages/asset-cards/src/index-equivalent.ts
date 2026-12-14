import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { readIndexJson, writeIndexJson } from './index-json.js';
import type { CardIndex } from './types.js';

async function hash(path: string): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer);
  return digest.digest('hex');
}

/** Compare serialized content using the other build's timestamp, which is metadata rather than card content. */
export async function newerEquivalent(
  path: string,
  temporary: string,
  index: CardIndex,
  started: number,
): Promise<boolean> {
  try {
    const before = await stat(path);
    if (before.mtimeMs < started) return false;
    const existing = (await readIndexJson(path)) as Partial<CardIndex>;
    if (typeof existing.built !== 'string') return false;
    await writeIndexJson(temporary, { ...index, built: existing.built });
    const candidate = await stat(temporary);
    if (before.size !== candidate.size || (await hash(path)) !== (await hash(temporary))) return false;
    const after = await stat(path);
    return (
      before.ino === after.ino &&
      before.size === after.size &&
      before.mtimeMs === after.mtimeMs &&
      before.ctimeMs === after.ctimeMs
    );
  } catch {
    return false;
  }
}
