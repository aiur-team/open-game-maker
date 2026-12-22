import { writeFileSync } from 'node:fs';
import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { watchTransfer, type QaTransfer } from './qa-transfer.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launch>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;
type Page = Awaited<ReturnType<Context['newPage']>>;
export type VoiceEvidence = {
  clip?: string;
  captureFailure?: string;
  transfer?: QaTransfer;
  writeDeploymentVerdict?: (verified: boolean) => void;
};

const VIEWPORT = { width: 390, height: 844 };
export const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';

export function writeVoiceReport(path: string, evidence: Record<string, unknown>): (verified: boolean) => void {
  const write = (deploymentVerified: boolean) =>
    writeFileSync(path, `${JSON.stringify({ ...evidence, deploymentVerified }, null, 2)}\n`);
  write(false);
  return write;
}

export async function openVoiceRecording(browser: Browser, out: string, webkit: boolean, clipName = 'voice-e2e.webm') {
  const clip = join(out, clipName);
  await rm(clip, { force: true });
  const dir = await mkdtemp(join(out, '.voice-video-'));
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      hasTouch: true,
      // New Game must route the draft fixture or it would create real work.
      serviceWorkers: 'block',
      ...(webkit ? { isMobile: true, userAgent: IPHONE_UA } : {}),
      recordVideo: { dir, size: VIEWPORT },
    });
    const readTransfer = watchTransfer(context);
    return {
      context,
      async finish(page?: Page): Promise<VoiceEvidence> {
        const transfer = await readTransfer();
        try {
          await context.close();
          if (!page) return { transfer };
          const video = page.video();
          if (!video) throw new Error('browser did not record the voice check');
          const source = await video.path();
          if ((await stat(source)).size === 0) throw new Error('browser recording is empty');
          await rename(source, clip);
          return { clip, transfer };
        } catch (error) {
          return { captureFailure: String(error), transfer };
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
