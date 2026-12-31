import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AppScreen } from './app-screens.js';
import { FONT_STYLESHEET } from './parity-app-live.js';
import { captureDesign, designFile } from './parity-design.js';
import type { DesignPage } from './parity-design-page.js';

/** The picture Kevin approved at one size, in the shape a drawn design has. Its parts are six bands, so a small change in
 * one place can't hide in the average of the whole screen. */
function approvedPicture(root: string, pattern: string, width: number, height: number) {
  const path = `/${pattern.replace('{size}', `${width}x${height}`)}`;
  const image = readFileSync(designFile(root, path));
  const digest = createHash('sha256').update(image).digest('hex');
  const h = height / 6;
  const bands = Array.from(
    { length: 6 },
    (_, at) => [`band ${at + 1} of 6`, { x: 0, y: at * h, w: width, h }] as const,
  );
  return {
    image,
    parts: Object.fromEntries(bands),
    assets: { [path]: digest },
    assetsVerified: true,
    errors: [] as string[],
  };
}

/** What an app screen is compared with at one size: its approved picture, or its board drawn now. */
export async function captureMock(
  browser: Parameters<typeof captureDesign>[0],
  root: string,
  entry: AppScreen,
  design: { url: string; state?: DesignPage },
  width: number,
  height: number,
  parts: Record<string, { design: string }>,
  clock: Parameters<typeof captureDesign>[4],
) {
  if (entry.picture) return approvedPicture(root, entry.picture, width, height);
  return captureDesign(browser, design.url, width, height, clock, {
    fontStylesheet: FONT_STYLESHEET,
    page: design.state ? undefined : entry.page,
    state: design.state,
    parts: Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.design])),
    strictResources: true,
    requiredFonts: entry.fonts,
  });
}
