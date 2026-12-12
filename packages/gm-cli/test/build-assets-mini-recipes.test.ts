import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { buildAudio } from '../src/commands/build/assets/audio.js';
import { buildImage } from '../src/commands/build/assets/image.js';
import type { BuildJob } from '../src/commands/build/assets/types.js';

const ffmpegAvailable = ['ffmpeg', 'ffprobe'].every(
  (tool) => spawnSync(tool, ['-version'], { stdio: 'ignore' }).status === 0,
);

function job(kind: 'image' | 'audio', source: string): BuildJob {
  return {
    kind,
    cacheKind: kind === 'image' ? 'sprite' : 'music',
    slug: kind,
    items: [
      {
        source,
        entry: {
          id: `t3:fixture/${kind}`,
          path: basename(source),
          sha256: 'a'.repeat(64),
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          added: '2026-12-12',
        },
      },
    ],
    tiers: ['mini'],
    recipe: {},
  };
}

describe('mini asset recipes', () => {
  it('keeps the original pixels and rewrites companion sheet paths to lossless PNG files', async () => {
    const cwd = testTempDir('gm-mini-image-');
    const source = join(cwd, 'front.png');
    const companion = join(cwd, 'back.png');
    const pixels = Buffer.from(Array.from({ length: 512 * 4 }, (_, index) => index % 256));
    await sharp(pixels, { raw: { width: 512, height: 1, channels: 4 } })
      .png()
      .toFile(source);
    await sharp({ create: { width: 8, height: 8, channels: 4, background: '#11223344' } })
      .png()
      .toFile(companion);

    const sprite = job('image', source);
    sprite.items[0]!.files = [
      { path: 'front.png', absolute: source },
      { path: 'back.png', absolute: companion },
    ];
    sprite.items[0]!.meta = { sprite: { drawn_view: 'iso', facings: { N: 'front.png', S: 'back.png' } } };

    const result = await buildImage(sprite);
    const built = result.assets['t3:fixture/image']!;
    expect(built.file).toEqual({ mini: expect.stringMatching(/\.png$/) });
    const primary = built.file.mini!;
    const back = built.meta?.sprite?.facings?.S;
    expect(built.meta?.sprite?.facings?.N).toBe(primary);
    expect(back).toMatch(/\.png$/);
    expect(result.companions?.['t3:fixture/image']).toEqual([back]);
    expect(await sharp(result.buffers[primary]!).metadata()).toMatchObject({ format: 'png', width: 512, height: 1 });
    expect(await sharp(result.buffers[primary]!).raw().toBuffer()).toEqual(pixels);
    expect(await sharp(result.buffers[back!]!).metadata()).toMatchObject({ format: 'png', width: 8, height: 8 });
  });

  it.each([
    { space: 'rgb16', profile: undefined },
    { space: 'grey16', profile: undefined },
    { space: 'rgb16', profile: 'srgb' },
  ])('keeps $space PNG samples lossless with ICC profile $profile', async ({ space, profile }) => {
    const source = join(testTempDir('gm-mini-image-depth-'), `${space}.png`);
    const pixels = Uint16Array.of(1234, 23456, 34567, 45678, 56789, 65432);
    const fixture = sharp(pixels, { raw: { width: 2, height: 1, channels: 3 } }).toColourspace(space);
    if (profile) fixture.withIccProfile(profile);
    await fixture.png().toFile(source);
    const expected = await sharp(source, { ignoreIcc: true }).toColourspace(space).raw({ depth: 'ushort' }).toBuffer();

    const result = await buildImage(job('image', source));
    const file = result.assets['t3:fixture/image']!.file.mini!;
    const output = result.buffers[file]!;
    expect(await sharp(output).metadata()).toMatchObject({
      format: 'png',
      space,
      bitsPerSample: 16,
      hasProfile: profile !== undefined,
    });
    expect(await sharp(output, { ignoreIcc: true }).toColourspace(space).raw({ depth: 'ushort' }).toBuffer()).toEqual(
      expected,
    );
  });

  it('preserves 8-bit Display P3 PNG samples and their ICC profile', async () => {
    const source = join(testTempDir('gm-mini-image-profile-'), 'wide-gamut.png');
    const pixels = Buffer.from([255, 0, 90, 20, 220, 30]);
    await sharp(pixels, { raw: { width: 2, height: 1, channels: 3 } })
      .withIccProfile('p3')
      .png()
      .toFile(source);
    const input = await sharp(source).metadata();
    expect(input.hasProfile).toBe(true);

    const result = await buildImage(job('image', source));
    const file = result.assets['t3:fixture/image']!.file.mini!;
    const output = result.buffers[file]!;
    const expected = await sharp(source, { ignoreIcc: true }).raw().toBuffer();
    expect(await sharp(output, { ignoreIcc: true }).raw().toBuffer()).toEqual(expected);
    expect((await sharp(output).metadata()).icc).toEqual(input.icc);
  });

  it('rejects a sheet above the Mini dimension limit', async () => {
    const source = join(testTempDir('gm-mini-image-cap-'), 'too-wide.png');
    await sharp({ create: { width: 513, height: 1, channels: 3, background: '#123' } })
      .png()
      .toFile(source);

    await expect(buildImage(job('image', source))).rejects.toThrow(/too-wide\.png.*513.*512/);
  });

  it('rejects an animated source whose frames would be lost in a Mini PNG', async () => {
    const source = join(testTempDir('gm-mini-animated-image-'), 'animated.gif');
    const frames = Buffer.from([255, 0, 0, 0, 255, 0]);
    await sharp(frames, { raw: { width: 1, height: 2, channels: 3, pageHeight: 1 } })
      .gif()
      .toFile(source);
    expect(await sharp(source).metadata()).toMatchObject({ pages: 2 });

    await expect(buildImage(job('image', source))).rejects.toThrow(/animated\.gif.*static.*PNG/i);
  });

  it('rejects an animated PNG even when the decoder only sees the default image', async () => {
    const source = join(testTempDir('gm-mini-animated-png-'), 'animated.png');
    // A 1×1 APNG with a red frame followed by a green frame.
    const animation =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEACgAAWn8w0AAAAAxJREFUeJxj+M/AAAADAQEAyf6S7wAAABpmY1RMAAAAAQAAAAEAAAABAAAAAAAAAAAAAQAKAADBDNoEAAAAEGZkQVQAAAACeJxjYPjPAAACAgEAGz+uYAAAAABJRU5ErkJggg==';
    writeFileSync(source, Buffer.from(animation, 'base64'));

    await expect(buildImage(job('image', source))).rejects.toThrow(/animated\.png.*static.*PNG/i);
  });

  it.each([
    { sheet: 'missing.png', includeInLock: false },
    { sheet: 'back.svg', includeInLock: true },
  ])('rejects an unbuilt Mini companion $sheet', async ({ sheet, includeInLock }) => {
    const source = join(testTempDir('gm-mini-missing-sheet-'), 'front.png');
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123' } })
      .png()
      .toFile(source);
    const sprite = job('image', source);
    sprite.items[0]!.files = [
      { path: 'front.png', absolute: source },
      ...(includeInLock ? [{ path: sheet, absolute: join(dirname(source), sheet) }] : []),
    ];
    sprite.items[0]!.meta = { sprite: { drawn_view: 'iso', facings: { N: 'front.png', S: sheet } } };
    await expect(buildImage(sprite)).rejects.toThrow(`Mini sprite sheet ${sheet}`);
  });

  it.skipIf(!ffmpegAvailable)(
    'encodes a stereo MP3 with embedded cover art as audio-only 22.05 kHz mono at 64 kbps',
    async () => {
      const cwd = testTempDir('gm-mini-audio-');
      const source = join(cwd, 'tone.mp3');
      const cover = join(cwd, 'cover.png');
      await sharp({ create: { width: 513, height: 1, channels: 3, background: '#123' } })
        .png()
        .toFile(cover);
      execFileSync('ffmpeg', [
        '-nostdin',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=duration=0.2:sample_rate=44100',
        '-i',
        cover,
        '-map',
        '0:a:0',
        '-map',
        '1:v:0',
        '-ac',
        '2',
        '-c:a',
        'libmp3lame',
        '-c:v',
        'copy',
        '-disposition:v',
        'attached_pic',
        source,
      ]);

      const result = await buildAudio(job('audio', source));
      const file = result.assets['t3:fixture/audio']!.file;
      expect(file).toEqual({ mini: expect.stringMatching(/\.mp3$/) });
      const filename = file.mini!;
      const output = join(cwd, filename);
      writeFileSync(output, result.buffers[filename]!);
      const probe = execFileSync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels,bit_rate', '-of', 'json', output],
        { encoding: 'utf8' },
      );
      expect(JSON.parse(probe).streams).toEqual([
        { codec_name: 'mp3', sample_rate: '22050', channels: 1, bit_rate: '64000' },
      ]);
    },
  );
});
