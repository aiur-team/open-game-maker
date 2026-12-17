import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ viewports: [] as unknown[], sceneSeconds: [] as number[] }));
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
  recordTrailerVideo: async (_hooks: unknown, options: { seconds: number }) =>
    void seen.sceneSeconds.push(options.seconds),
}));
vi.mock('../src/capture.js', () => ({ ffmpeg: () => {} }));

import { captureTrailer, trailerScriptSchema } from '../src/trailer.js';

it('refuses to publish a trailer when every scene is silent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trailer-silent-'));
  try {
    await expect(
      captureTrailer({
        serveDir: dir,
        outDir: dir,
        script: trailerScriptSchema.parse([{ seconds: 15 }]),
        software: true,
      }),
    ).rejects.toThrow('did not request audible SDK soundtrack');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('records each scenario once and snaps the internal cut to the soundtrack beat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trailer-once-'));
  seen.viewports.length = 0;
  seen.sceneSeconds.length = 0;
  try {
    await expect(
      captureTrailer({
        serveDir: dir,
        outDir: dir,
        script: trailerScriptSchema.parse([{ seconds: 8 }, { scenario: 'combo', seconds: 8 }]),
        software: true,
        bpm: 100,
      }),
    ).rejects.toThrow('did not request audible SDK soundtrack');
    expect(seen.viewports).toEqual([
      { width: 640, height: 360 },
      { width: 640, height: 360 },
    ]);
    expect(seen.sceneSeconds).toEqual([7.8, 8.2]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
