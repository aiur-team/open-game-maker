import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { ffmpeg, hasFfmpeg } from '../src/capture.js';
import { sideBySide } from '../src/qa/media.js';

const ffmpegAvailable = hasFfmpeg();

it.skipIf(!ffmpegAvailable)('rejects a stacked clip when one seek leaves no frames (requires ffmpeg)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-qa-stack-'));
  try {
    const input = join(dir, 'input.webm');
    const output = join(dir, 'output.mp4');
    ffmpeg('ffmpeg', ['-f', 'lavfi', '-i', 'color=s=16x16:r=25', '-t', '0.2', '-c:v', 'libvpx-vp9', input]);
    expect(() => sideBySide([input, input], output, true, 'ffmpeg', [1, 0])).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
