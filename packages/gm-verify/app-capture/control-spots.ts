import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from 'playwright';

import { askedControls } from '@ogm/contracts/input';

import { sharedControlSpots, type PlacedButton } from '../src/control-places';

const found: { viewport: string; problem: string }[] = [];

/**
 * On a touch screen, show every declared control set in turn, then the game's own again, and record the spots two sets
 * give to different actions (#4927). Before the app menu, which may hide the controls. Writes `control-spots.json`.
 */
export async function measureControlSpots(page: Page, manifest: object, out: string) {
  const { inputs } = manifest as { inputs?: { controls?: Record<string, { landscape?: string }> } };
  /* The app itself draws the set that stands in for one of these sideways. */
  const sets = Object.keys(askedControls(inputs?.controls ?? {}));
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const viewport = `${width}x${height}`;
  try {
    if (sets.length < 2 || !(await page.evaluate(() => matchMedia('(pointer: coarse)').matches))) return;
    const drawn = await page.evaluate(async (names) => {
      type Game = { showControls?: (set: string) => string | undefined };
      const game = (window as unknown as { __ogmHost?: { game?: Game } }).__ogmHost?.game;
      if (!game?.showControls) throw new Error('this app cannot show a control set');
      const placed: Record<string, PlacedButton[]> = {};
      let own: string | undefined;
      for (const name of names) {
        const replaced = game.showControls(name);
        own ??= replaced;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        /* Boxes, not visibility: a title screen may hide the layer, yet each set keeps its places. */
        placed[name] = [...document.querySelectorAll<HTMLElement>('.game-frame iframe + div [data-action]')].map(
          (button) => {
            const { left, top, width, height } = button.getBoundingClientRect();
            return { action: button.dataset.action!, rect: { left, top, width, height } };
          },
        );
      }
      if (own) game.showControls(own);
      return placed;
    }, sets);
    if (!Object.values(drawn).some((buttons) => buttons.some(({ rect }) => rect.width > 0)))
      throw new Error('no set drew a button');
    for (const problem of sharedControlSpots(drawn)) found.push({ viewport, problem });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    found.push({ viewport, problem: `could not measure the control sets: ${reason}` });
  } finally {
    writeFileSync(resolve(out, 'control-spots.json'), JSON.stringify(found));
  }
}
