import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ viewports: [] as unknown[], sizes: [] as unknown[], ffmpeg: [] as string[][] }));
vi.mock('../src/browser.js', () => ({
  launch: async () => ({ close: async () => {} }),
  openGame: async (_browser: unknown, _url: string, options: { contextOptions: { viewport: unknown } }) => (
    seen.viewports.push(options.contextOptions.viewport),
    {
      hooks: {},
      game: { evaluate: async () => ({ sdk: true, events: [], unsupported: [] }) },
      close: async () => {},
    }
  ),
}));
vi.mock('../src/server.js', () => ({
  serveStatic: async () => ({ url: 'http://127.0.0.1:1234/', close: async () => {} }),
}));
vi.mock('../src/semaphore.js', () => ({ acquireSlot: async () => ({ release() {} }) }));
vi.mock('../src/trailer-video.js', () => ({
  recordTrailerVideo: async (_hooks: unknown, options: { size?: unknown }) => void seen.sizes.push(options.size),
}));
vi.mock('../src/trailer-log.js', () => ({
  soundLogCues: () => [{ file: 'hit.wav', time: 1.5, gain: 0.8 }],
}));
vi.mock('../src/capture.js', () => ({
  ffmpeg: (_binary: string, args: string[]) => {
    seen.ffmpeg.push(args);
    writeFileSync(args.at(-1)!, '');
  },
}));

import { captureTrailer, trailerScriptSchema } from '../src/trailer.js';

it('captures a 9:16 phone cut with the game audio mixed under it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trailer-portrait-'));
  try {
    const paths = await captureTrailer({
      serveDir: dir,
      outDir: dir,
      script: trailerScriptSchema.parse([{ seconds: 15 }]),
      software: true,
      portrait: true,
    });
    expect(paths).toEqual([join(dir, 'trailer-portrait.mp4')]);
    expect(existsSync(paths[0]!)).toBe(true);
    expect(existsSync(join(dir, 'trailer-landscape.mp4'))).toBe(false);
    expect(existsSync(join(dir, 'trailer-landscape.frames.json'))).toBe(false);
    expect(seen.viewports).toEqual([{ width: 360, height: 640 }]);
    expect(seen.sizes).toEqual([{ width: 720, height: 1280 }]);
    const mix = seen.ffmpeg[0]!.join(' ');
    expect(mix).toContain('hit.wav');
    expect(mix).toContain('adelay=1500:all=1');
    expect(mix).toContain('-c:a aac');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
