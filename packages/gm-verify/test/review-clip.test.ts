import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasFfmpeg } from '../src/capture.js';
import { encodeReviewClip } from '../src/qa/media.js';

describe('review clips', () => {
  it.skipIf(!hasFfmpeg())(
    'keeps a sequence longer than 20 seconds (requires ffmpeg)',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'review-clip-long-'));
      try {
        const input = join(dir, 'input.mp4');
        const output = join(dir, 'clip.mp4');
        execFileSync('ffmpeg', [
          '-loglevel',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=64x64:r=10:d=22',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          input,
        ]);
        encodeReviewClip(input, output, 0, 'ffmpeg', 22);
        const duration = Number(
          execFileSync(
            'ffprobe',
            ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', output],
            { encoding: 'utf8' },
          ),
        );
        expect(duration).toBeGreaterThan(21);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it.skipIf(!hasFfmpeg())(
    'trims ten seconds of black and rejects a flat opening (requires ffmpeg)',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'review-clip-'));
      try {
        const input = join(dir, 'input.mp4');
        const output = join(dir, 'clip.mp4');
        execFileSync('ffmpeg', [
          '-loglevel',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=black:s=64x64:r=10:d=10',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=64x64:r=10:d=3',
          '-filter_complex',
          '[0:v][1:v]concat=n=2:v=1:a=0',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          input,
        ]);
        expect(() => encodeReviewClip(input, output, 0)).toThrow(/flat colour/);
        expect(existsSync(output)).toBe(false);
        encodeReviewClip(input, output, 10);
        const first = execFileSync('ffmpeg', [
          '-loglevel',
          'error',
          '-i',
          output,
          '-frames:v',
          '1',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'gray',
          'pipe:1',
        ]);
        expect(Math.max(...first) - Math.min(...first)).toBeGreaterThan(30);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
