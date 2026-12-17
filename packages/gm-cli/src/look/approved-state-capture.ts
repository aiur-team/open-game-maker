import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIEWPORTS, type ApprovedCapture, type ApprovedState } from '@ogm/contracts';
import sharp from 'sharp';
import type { GmContext } from '../command.js';
import { captureLive } from './parity-live.js';
import { parityImage } from './parity-parts.js';
import { image } from './score.js';

export async function compareApprovedState(
  baseline: Buffer,
  rendered: Buffer,
  lock: ApprovedState,
  out: string,
  suffix = '',
): Promise<{ problems: string[]; sheet: string }> {
  const [before, after] = await Promise.all([image(baseline), image(rendered)]);
  const { width, height } = VIEWPORTS[lock.viewport];
  if ([before, after].some((frame) => frame.width !== width || frame.height !== height))
    throw new Error(`expected a ${width}x${height} approved and current still`);
  const problems = lock.elements.flatMap(({ id, ...box }) => {
    const diff = parityImage(before, after, box);
    return diff.pass
      ? []
      : [
          `${lock.screen}/${id} regressed (SSIM ${diff.ssim.toFixed(3)}, mean colour difference ${diff.meanColour.toFixed(2)})`,
        ];
  });
  const sheet = join(out, `${lock.screen}-${width}x${height}${suffix}.png`);
  const labels = Buffer.from(
    `<svg width="${width * 2}" height="32"><rect width="100%" height="100%" fill="black"/><g fill="white" font-family="sans-serif" font-size="18"><text x="8" y="23">Approved ${lock.head.slice(0, 7)}</text><text x="${width + 8}" y="23">Current</text></g></svg>`,
  );
  await mkdir(out, { recursive: true });
  const comparison = await sharp({ create: { width: width * 2, height: height + 32, channels: 3, background: '#000' } })
    .composite([
      { input: labels, left: 0, top: 0 },
      { input: baseline, left: 0, top: 32 },
      { input: rendered, left: width, top: 32 },
    ])
    .png()
    .toBuffer();
  await writeFile(sheet, comparison);
  return { problems, sheet };
}

/** Reuse design parity's app-shell capture with a fixed clock and the approved scenario. */
export async function captureApprovedState(
  ctx: GmContext,
  dist: string,
  slug: string,
  lock: ApprovedCapture,
): Promise<Buffer> {
  const verify = await import('@ogm/gm-verify');
  const slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
  try {
    const server = await verify.serveStatic(dist, { game: true });
    try {
      const shellDir = join(dirname(fileURLToPath(import.meta.resolve('@ogm/gm-verify'))), 'shell');
      const shell = await verify.serveStatic(shellDir);
      try {
        const game = new URL(server.url);
        game.searchParams.set('scenario', lock.scenario);
        if (lock.seed !== undefined) game.searchParams.set('seed', String(lock.seed));
        const host = new URL(verify.hostFrameUrl(shell.url, game.href, 'mobile', slug));
        host.searchParams.set('published', '1');
        const { width, height } = VIEWPORTS[lock.viewport];
        const browser = await verify.launchWebkit();
        try {
          const rendered = await captureLive(
            browser,
            host.href,
            width,
            height,
            lock.scenario,
            undefined,
            undefined,
            undefined,
            lock.settle_ms,
            Date.UTC(2026, 0, 1),
          );
          return rendered.image;
        } finally {
          await browser.close();
        }
      } finally {
        await shell.close();
      }
    } finally {
      await server.close();
    }
  } finally {
    slot.release();
  }
}
