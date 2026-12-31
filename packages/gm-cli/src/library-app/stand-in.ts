import { extname } from 'node:path';

import type { CatalogAsset, ResolvedCard } from '@ogm/asset-cards';

import type { GmContext } from '../command.js';
import { preview, type LockAnswer } from './catalogue.js';
import { imageStandIn } from './image-stand-in.js';
import { keep, standInPath } from './store.js';

const AUDIO = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac']);
const RATE = 8_000;

/** Silence as long as the original, with a soft tick at each second. */
export function audioStandIn(seconds: number): Buffer {
  const samples = Math.max(1, Math.round(seconds * RATE));
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let at = 0; at < samples; at += 1) {
    const tick = at % RATE;
    if (tick < RATE / 25)
      wav.writeInt16LE(Math.round(3_000 * Math.sin((2 * Math.PI * 440 * tick) / RATE)), 44 + at * 2);
  }
  return wav;
}

/**
 * Writes the stand-in for an asset whose original may not leave the studio, with the size, frames and anchors that its
 * lock entry names. False when there is none for this kind of file.
 */
export async function writeStandIn(
  ctx: GmContext,
  downloads: string,
  { entry, files }: LockAnswer,
  asset: Pick<CatalogAsset, 'durationSeconds'>,
): Promise<boolean> {
  const put = (path: string, bytes: Buffer) => keep(standInPath(downloads, entry, path), bytes);
  const extension = extname(entry.path).toLowerCase();
  if (AUDIO.has(extension)) {
    if (!asset.durationSeconds) return false;
    await put(entry.path, audioStandIn(asset.durationSeconds));
    return true;
  }
  if (extension === '.glb') {
    const model = await modelOf(entry.meta ?? {}, await preview(ctx, entry.id));
    if (model) await put(entry.path, model);
    return model !== undefined;
  }
  if (!files.find(({ path }) => path === entry.path)?.image) return false;
  const picture = await preview(ctx, entry.id);
  for (const { path, image } of files) {
    const bytes = image && (await imageStandIn(image, picture, { path, meta: entry.meta }));
    if (bytes) await put(path, bytes);
    else if (path === entry.path) return false;
  }
  return true;
}

async function modelOf(meta: object, picture: Buffer | undefined) {
  const { modelStandIn } = await import('./model-stand-in.js');
  return modelStandIn(meta as Pick<ResolvedCard, 'geometry' | 'rig'>, picture);
}
