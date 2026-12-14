import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import type { HookDriver } from '../src/hooks.js';
import { trailerAudioArgs } from '../src/trailer-audio.js';
import { PORTRAIT_SIZE } from '../src/trailer-check.js';
import { recordTrailerVideo, trailerVideoArgs } from '../src/trailer-video.js';

it('letterboxes the portrait cut into 720×1280', () => {
  expect(trailerVideoArgs('frames', 30, 'out.mp4', PORTRAIT_SIZE).join(' ')).toContain(
    'scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:',
  );
});

const ffmpegAvailable = ['ffmpeg', 'ffprobe'].every(
  (binary) => spawnSync(binary, ['-version'], { stdio: 'ignore' }).status === 0,
);

it.skipIf(!ffmpegAvailable)(
  'encodes a 1280×720 phone-safe trailer at the requested frame rate (requires ffmpeg)',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trailer-video-'));
    const image = join(dir, 'frame.png');
    const output = join(dir, 'trailer.mp4');
    try {
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=red:size=32x32',
        '-frames:v',
        '1',
        image,
      ]);
      const data = `data:image/png;base64,${readFileSync(image).toString('base64')}`;
      const hooks = {
        advanceTime: async () => {},
        inject: async () => {},
        page: { clock: { runFor: async () => {} } },
        game: { evaluate: async () => {}, locator: () => ({ first: () => ({ evaluate: async () => data }) }) },
      } as unknown as HookDriver;
      await recordTrailerVideo(hooks, { script: [], seconds: 1, fps: 10 }, output);
      const probe = JSON.parse(
        execFileSync(
          'ffprobe',
          [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            'stream=width,height,codec_name,profile,level,pix_fmt,r_frame_rate',
            '-of',
            'json',
            output,
          ],
          { encoding: 'utf8' },
        ),
      );
      expect(probe.streams[0]).toMatchObject({
        width: 1280,
        height: 720,
        codec_name: 'h264',
        profile: 'Main',
        level: 41,
        pix_fmt: 'yuv420p',
        r_frame_rate: '10/1',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30_000,
);

it.skipIf(!ffmpegAvailable)(
  'encodes a 720×1280 portrait cut and mixes game audio under it (requires ffmpeg)',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'trailer-portrait-mix-'));
    const run = (args: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
    try {
      run(['-f', 'lavfi', '-i', 'color=red:size=640x360', '-frames:v', '10', join(dir, 'f%05d.png')]);
      run(trailerVideoArgs(dir, 10, join(dir, 'silent.mp4'), PORTRAIT_SIZE));
      run(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.3', join(dir, 'hit.wav')]);
      const clip = join(dir, 'trailer-portrait.mp4');
      run(trailerAudioArgs(join(dir, 'silent.mp4'), clip, 1, [{ file: join(dir, 'hit.wav'), time: 0.2, gain: 0.8 }]));
      const probe = JSON.parse(
        execFileSync(
          'ffprobe',
          ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', clip],
          { encoding: 'utf8' },
        ),
      );
      expect(probe.streams).toEqual([
        expect.objectContaining({ codec_type: 'video', codec_name: 'h264', width: 720, height: 1280 }),
        expect.objectContaining({ codec_type: 'audio', codec_name: 'aac' }),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30_000,
);
