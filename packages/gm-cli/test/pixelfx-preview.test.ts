import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { expect, it } from 'vitest';

import {
  encodeAndPublish,
  encodeCommands,
  previewName,
} from '../../../apps/web/title-town/tools/pixelfx-preview-plan.mjs';

const ffmpegAvailable = ['ffmpeg', 'ffprobe'].every(
  (tool) => spawnSync(tool, ['-version'], { stdio: 'ignore' }).status === 0,
);

it.skipIf(!ffmpegAvailable)(
  'encodes a synthetic effect as a phone MP4 and looping GIF (requires ffmpeg and ffprobe)',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'pixelfx-preview-test-'));
    try {
      const webm = join(dir, 'input.webm');
      const mp4 = join(dir, 'effect.mp4');
      const gif = join(dir, 'effect.gif');
      execFileSync('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=red:s=16x16:d=0.5',
        '-c:v',
        'libvpx-vp9',
        webm,
      ]);
      const [, gifArgs] = encodeCommands(webm, mp4, gif);
      encodeAndPublish(webm, mp4, gif);
      const mp4Codec = execFileSync(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'csv=p=0', mp4],
        { encoding: 'utf8' },
      ).trim();
      expect(mp4Codec).toBe('h264,yuv420p');
      expect(gifArgs).toContain('0');
      expect(gifArgs).toContain(gif);
      expect(readFileSync(gif).includes(Buffer.from('NETSCAPE2.0\x03\x01\x00\x00\x00'))).toBe(true);
      expect(previewName('fire/spark')).toBe('fire__spark');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it('keeps existing previews intact when the second encoding fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixelfx-preview-failure-'));
  try {
    const webm = join(dir, 'invalid.webm');
    const mp4 = join(dir, 'effect.mp4');
    const gif = join(dir, 'effect.gif');
    writeFileSync(webm, 'not a video');
    writeFileSync(mp4, 'previous mp4');
    writeFileSync(gif, 'previous gif');
    expect(() =>
      encodeAndPublish(webm, mp4, gif, (args) => {
        if (args.at(-1)?.endsWith('.mp4')) writeFileSync(args.at(-1)!, 'partial mp4');
        else throw new Error('GIF encoder failed');
      }),
    ).toThrow('GIF encoder failed');
    expect(readFileSync(mp4, 'utf8')).toBe('previous mp4');
    expect(readFileSync(gif, 'utf8')).toBe('previous gif');
    expect(readdirSync(dir).some((name) => name.startsWith('.pixelfx-preview-'))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('restores existing previews when publishing the second format fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixelfx-preview-rename-'));
  try {
    const webm = join(dir, 'input.webm');
    const mp4 = join(dir, 'effect.mp4');
    const gif = join(dir, 'effect.gif');
    writeFileSync(webm, 'input');
    writeFileSync(mp4, 'previous mp4');
    writeFileSync(gif, 'previous gif');
    const run = (args: string[]) => writeFileSync(args.at(-1)!, `encoded ${basename(args.at(-1)!)}`);
    const move = (from: string, to: string) => {
      if (to === gif && basename(from) === 'effect.gif') throw new Error('publish rename failed');
      return renameSync(from, to);
    };
    expect(() => encodeAndPublish(webm, mp4, gif, run, move)).toThrow('publish rename failed');
    expect(readFileSync(mp4, 'utf8')).toBe('previous mp4');
    expect(readFileSync(gif, 'utf8')).toBe('previous gif');
    expect(readdirSync(dir).some((name) => name.startsWith('.pixelfx-preview-'))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('retains a backup when a rollback rename also fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixelfx-preview-rollback-'));
  try {
    const webm = join(dir, 'input.webm');
    const mp4 = join(dir, 'effect.mp4');
    const gif = join(dir, 'effect.gif');
    writeFileSync(webm, 'input');
    writeFileSync(mp4, 'previous mp4');
    writeFileSync(gif, 'previous gif');
    const run = (args: string[]) => writeFileSync(args.at(-1)!, `encoded ${basename(args.at(-1)!)}`);
    const move = (from: string, to: string) => {
      if (to === gif && basename(from) === 'effect.gif') throw new Error('publish rename failed');
      if (to === mp4 && basename(from) === 'previous.mp4') throw new Error('restore rename failed');
      return renameSync(from, to);
    };
    expect(() => encodeAndPublish(webm, mp4, gif, run, move)).toThrow(/backups remain in/);
    const staging = readdirSync(dir).find((name) => name.startsWith('.pixelfx-preview-'));
    expect(staging).toBeDefined();
    expect(readFileSync(join(dir, staging!, 'previous.mp4'), 'utf8')).toBe('previous mp4');
    expect(readFileSync(gif, 'utf8')).toBe('previous gif');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
