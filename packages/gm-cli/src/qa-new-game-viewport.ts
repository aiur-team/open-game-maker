import { execFile } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

import { watchTransfer, type QaTransfer } from './qa-transfer.js';
import { newGameSteps, type CreatedGame } from './qa-new-game-steps.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Viewport = { width: number; height: number };

async function encodeMp4(video: string, mp4: string): Promise<void> {
  await promisify(execFile)(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-i',
      video,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-threads',
      '2',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '27',
      '-movflags',
      '+faststart',
      mp4,
    ],
    { timeout: 10 * 60_000 },
  );
}

export type NewGameViewportConfig = {
  origin: string;
  cookie: { name: string; value: string };
  out: string;
  viewport: Viewport;
  onCreated?: (game: CreatedGame) => Promise<void>;
  verify: (
    page: Page,
    gameId: string,
    requestId: string,
    finishedAt: number,
    still: (name: string) => Promise<void>,
    turns: readonly string[],
  ) => Promise<void>;
  cleanup: (game: CreatedGame) => Promise<void>;
};

/** Always attempt cleanup, including a failed create that returned a game ID. Never report success without an MP4. */
export async function newGameViewport(
  browser: Browser,
  config: NewGameViewportConfig,
  deps: {
    steps: typeof newGameSteps;
    encode: (video: string, mp4: string) => Promise<void>;
  } = {
    steps: newGameSteps,
    encode: encodeMp4,
  },
) {
  const name = `${config.viewport.width}x${config.viewport.height}`;
  const videoDir = join(config.out, `.video-${name}`);
  await mkdir(videoDir, { recursive: true });
  const context = await browser.newContext({
    viewport: config.viewport,
    deviceScaleFactor: 2,
    hasTouch: true,
    serviceWorkers: 'block',
    recordVideo: { dir: videoDir, size: config.viewport },
  });
  const readTransfer = watchTransfer(context);
  let transfer: QaTransfer | undefined;
  const failures: string[] = [];
  const stills: string[] = [];
  let game: CreatedGame | undefined;
  let videoPath: string | undefined;
  try {
    await context.addCookies([{ ...config.cookie, url: config.origin }]);
    const page = await context.newPage();
    const video = page.video();
    if (!video) throw new Error('browser did not start recording');
    videoPath = await video.path();
    const still = async (step: string) => {
      const path = join(config.out, `${name}-${step}.png`);
      await page.screenshot({ path });
      stills.push(path);
    };
    const result = await deps.steps(page, config.origin, still, async (value) => {
      await config.onCreated?.(value);
      game = value;
    });
    await config.verify(page, result.gameId, result.requestId, result.finishedAt, still, result.turns);
  } catch (error) {
    failures.push(error instanceof Error ? error.message.split('\n')[0]! : 'browser run failed');
  } finally {
    transfer = await readTransfer();
    try {
      await context.close();
    } catch {
      failures.push('browser recording could not be closed');
    }
    if (game) {
      try {
        await config.cleanup(game);
      } catch {
        failures.push('QA cleanup failed; inspect the run before retrying');
      }
    }
  }
  const mp4 = join(config.out, `${name}.mp4`);
  if (videoPath) {
    try {
      // ffmpeg can leave a playable but truncated file after a timeout. Publish only a complete encode.
      const pending = join(videoDir, `${basename(videoPath)}.mp4`);
      await deps.encode(videoPath, pending);
      await rename(pending, mp4);
    } catch {
      failures.push('MP4 encoding failed');
    }
  } else failures.push('browser recording is missing');
  return {
    viewport: name,
    ok: failures.length === 0,
    failures,
    stills,
    transfer,
    mp4: failures.includes('MP4 encoding failed') || !videoPath ? null : mp4,
  };
}
