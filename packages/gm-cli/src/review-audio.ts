import { execFileSync } from 'node:child_process';
import { extname } from 'node:path';
import { CommandError } from './command.js';

const AUDIO_TYPES: Record<string, { mime: string; format: string }> = {
  '.mp3': { mime: 'audio/mpeg', format: 'mp3' },
  '.wav': { mime: 'audio/wav', format: 'wav' },
  '.ogg': { mime: 'audio/ogg', format: 'ogg' },
  '.oga': { mime: 'audio/ogg', format: 'ogg' },
  '.m4a': { mime: 'audio/mp4', format: 'mov' },
};

export function reviewAudioType(path: string): { mime: string; format: string } | undefined {
  return AUDIO_TYPES[extname(path).toLowerCase()];
}

/** Decode the audio stream before uploading it as creator-review media. */
export function validateReviewAudio(path: string, format?: string): void {
  try {
    const progress = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-xerror',
        ...(format ? ['-f', format] : []),
        '-i',
        path,
        '-map',
        '0:a:0',
        '-progress',
        'pipe:1',
        '-nostats',
        '-f',
        'null',
        '-',
      ],
      {
        timeout: 60_000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe',
      },
    );
    if (![...progress.toString().matchAll(/^out_time_(?:us|ms)=(\d+)$/gm)].some((match) => Number(match[1]) > 0))
      throw new Error('audio contains no samples');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new CommandError('review audio validation requires ffmpeg');
    throw new CommandError('review audio failed validation: the file could not be decoded');
  }
}
