import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { generateIntakeWaveform, isWaveformPeaks } from '@ogm/asset-cards';
import type { AssetCard } from '@ogm/contracts';
import sharp from 'sharp';

type AudioPreviewRecord = { sourceHash: string; size: number; mtimeMs: number; ctimeMs: number; peaks: number[] };
const prepared = new WeakMap<AssetCard, AudioPreviewRecord>();

async function audioSource(packRoot: string, card: AssetCard): Promise<string | undefined> {
  const version = /@([^/@]+)$/.exec(card.id)?.[1];
  const source = card.source?.files.find((file) => file.role === 'primary');
  if (
    !version ||
    !/^[A-Za-z0-9._-]+$/u.test(version) ||
    version.includes('..') ||
    version === '.' ||
    !source ||
    source.path.includes('\\') ||
    isAbsolute(source.path) ||
    source.path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    return;
  const extracted = join(packRoot, version, 'extracted');
  const info = await lstat(extracted);
  if (!info.isDirectory() || info.isSymbolicLink()) return;
  const base = await realpath(extracted);
  const expected = resolve(base, source.path);
  const local = relative(base, expected);
  if (local.startsWith('..') || isAbsolute(local) || (await realpath(expected)) !== expected) return;
  return expected;
}

async function cover(path: string, seed: Buffer, peaks: readonly number[]): Promise<void> {
  const width = 96;
  const pixels = Buffer.alloc(width * width * 3);
  for (let y = 0; y < width; y++)
    for (let x = 0; x < width; x++) {
      const peak = peaks.length ? peaks[Math.floor((x / width) * peaks.length)]! : (seed[x % seed.length]! / 255) * 0.6;
      const bar = Math.abs(y - width / 2) < Math.max(1, peak * 32);
      const offset = (y * width + x) * 3;
      pixels[offset] = bar ? 125 + (seed[0]! % 80) : 20 + (seed[0]! % 20);
      pixels[offset + 1] = bar ? 125 + (seed[1]! % 80) : 20 + (seed[1]! % 20);
      pixels[offset + 2] = bar ? 125 + (seed[2]! % 80) : 20 + (seed[2]! % 20);
    }
  const image = await sharp(pixels, { raw: { width, height: width, channels: 3 } })
    .png()
    .toBuffer();
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, image, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function safeDerived(packRoot: string, name: string): Promise<string> {
  const base = await realpath(packRoot);
  const derived = join(base, 'derived');
  await mkdir(derived, { recursive: true });
  if ((await lstat(derived)).isSymbolicLink() || (await realpath(derived)) !== derived)
    throw new Error('Derived preview directory leaves its pack');
  const directory = join(derived, name);
  await mkdir(directory, { recursive: true });
  if ((await lstat(directory)).isSymbolicLink() || (await realpath(directory)) !== directory)
    throw new Error('Derived preview directory leaves its pack');
  return directory;
}

/** Produce local audio peaks by asset ID; never send source audio to a tagging service. */
export async function prepareAudioPreviews(
  packRoot: string,
  pack: string,
  cards: readonly AssetCard[],
  writeJson: (path: string, value: unknown) => Promise<void>,
  options: {
    generate?: (path: string) => Promise<number[]>;
    canDecode?: (card: AssetCard) => boolean;
    top?: 'packs' | 'inspiration';
  } = {},
): Promise<void> {
  const { generate = generateIntakeWaveform, canDecode = () => true, top = 'packs' } = options;
  for (const card of cards) {
    if (card.kind !== 'audio') continue;
    const primary = card.source?.files.find((file) => file.role === 'primary');
    const digest = createHash('sha256').update(card.id).digest();
    const name = digest.toString('hex');
    const source = await audioSource(packRoot, card).catch(() => undefined);
    let record = prepared.get(card);
    if (record) {
      const info = source ? await stat(source).catch(() => undefined) : undefined;
      if (
        !primary ||
        !info ||
        record.sourceHash !== primary.sha256 ||
        record.size !== info.size ||
        record.mtimeMs !== info.mtimeMs ||
        record.ctimeMs !== info.ctimeMs
      ) {
        prepared.delete(card);
        record = undefined;
      }
    }
    if (source && primary && !record && canDecode(card)) {
      try {
        const before = await stat(source);
        const peaks = await generate(source);
        const after = await stat(source);
        if (
          isWaveformPeaks(peaks) &&
          before.ino === after.ino &&
          before.size === after.size &&
          before.mtimeMs === after.mtimeMs &&
          before.ctimeMs === after.ctimeMs
        ) {
          record = {
            sourceHash: primary.sha256,
            size: after.size,
            mtimeMs: after.mtimeMs,
            ctimeMs: after.ctimeMs,
            peaks,
          };
          prepared.set(card, record);
        }
      } catch {
        // A later request may retry a missing decoder or transient source error.
      }
    }
    if (record) await writeJson(join(await safeDerived(packRoot, 'waveforms'), `${name}.json`), record);
    const thumb = `${top}/${pack}/derived/audio-covers/${name}.png`;
    if (!card.previews?.thumb || card.previews.thumb === thumb) {
      await cover(join(await safeDerived(packRoot, 'audio-covers'), `${name}.png`), digest, record?.peaks ?? []);
      card.previews = { ...card.previews, thumb };
    }
  }
}
