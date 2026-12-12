import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AssetCard } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { prepareAudioPreviews } from '../src/packs/intake-audio-previews.js';
import { generateIntakeWaveform } from '../../asset-cards/src/waveform.js';

const ffmpegAvailable = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

it.skipIf(!ffmpegAvailable)(
  'decodes supported audio without opening nested local resources (requires ffmpeg)',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'audio-intake-restricted-'));
    try {
      const fixture = fileURLToPath(
        new URL('../../../services/api/test/fixtures/waveform-sample.wav', import.meta.url),
      );
      const audio = join(root, 'sample.wav');
      await copyFile(fixture, audio);
      expect(await generateIntakeWaveform(audio)).toHaveLength(200);
      const manifest = join(root, 'input.wav');
      await writeFile(manifest, "ffconcat version 1.0\nfile 'sample.wav'\n");
      expect(await generateIntakeWaveform(manifest).catch(() => [])).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

it('generates a local waveform and fallback cover by asset ID during intake', async () => {
  const root = await mkdtemp(join(tmpdir(), 'audio-intake-'));
  let packRoot = join(root, 'stage');
  const id = 't1:sample/track@1';
  const name = createHash('sha256').update(id).digest('hex');
  const card = {
    id,
    kind: 'audio',
    source: { files: [{ path: 'track.wav', role: 'primary', sha256: `sha256:${'a'.repeat(64)}` }] },
  } as AssetCard;
  const writeJson = async (path: string, value: unknown) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(value));
  };
  const generate = vi.fn(async () => Array<number>(200).fill(0.5));
  try {
    await mkdir(join(packRoot, '1/extracted'), { recursive: true });
    await writeFile(join(packRoot, '1/extracted/track.wav'), 'audio');
    await prepareAudioPreviews(packRoot, 'sample', [card], writeJson, { generate });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await readFile(join(packRoot, 'derived/waveforms', `${name}.json`), 'utf8'))).toMatchObject({
      sourceHash: `sha256:${'a'.repeat(64)}`,
      peaks: Array<number>(200).fill(0.5),
    });
    const originalCover = await readFile(join(packRoot, 'derived/audio-covers', `${name}.png`));
    expect(originalCover.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(card.previews?.thumb).toBe(`packs/sample/derived/audio-covers/${name}.png`);
    const final = join(root, 'published');
    await rename(packRoot, final);
    packRoot = final;
    const cover = join(packRoot, 'derived/audio-covers', `${name}.png`);
    await writeFile(cover, 'incomplete cover');
    await prepareAudioPreviews(packRoot, 'sample', [card], writeJson, { generate });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await readFile(cover)).toEqual(originalCover);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('points an inspiration audio cover at the inspiration library', async () => {
  const root = await mkdtemp(join(tmpdir(), 'audio-inspiration-'));
  try {
    const card = { id: 't1:sample/track@1', kind: 'audio' } as AssetCard;
    await prepareAudioPreviews(root, 'sample', [card], async () => {}, { top: 'inspiration' });
    expect(card.previews?.thumb).toMatch(/^inspiration\/sample\/derived\/audio-covers\/[^/]+\.png$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('does not write previews through a symlinked derived directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'audio-intake-link-'));
  const packRoot = join(root, 'pack');
  const outside = join(root, 'outside');
  try {
    await mkdir(packRoot);
    await mkdir(outside);
    await symlink(outside, join(packRoot, 'derived'));
    const card = { id: 't1:sample/track@1', kind: 'audio' } as AssetCard;
    await expect(prepareAudioPreviews(packRoot, 'sample', [card], async () => {})).rejects.toThrow(
      'Derived preview directory leaves its pack',
    );
    expect(await readdir(outside)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
