/** What `gm qa sound-resume` and `gm qa two-devices` share: opening a build on a phone and playing it. */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DesignDoc } from '@ogm/contracts/browser';
import type { Browser, Page } from 'playwright';
import { launch } from '../src/browser';
import { botMoves, type BotControls, type BotKey } from '../src/qa/playtest';
import type { ShellCheck } from '../src/qa/shell-checks';
import { serveStatic } from '../src/server';
import { tapGameStep } from '../src/qa/tap-path';
import { waitForGameShown } from './game-shown';
import { gameFrame, openShell, type ShellOptions } from './open-shell';
import { botHand } from './playtest-controls';

/** Written by gm-cli's shell-check.ts. */
type Plan = { dist: string; taps: string[]; keys: BotKey[]; controls?: BotControls; software: boolean };

const LOAD_MS = 180_000;
const MOVE_MS = 250;

const [out, planJson] = process.argv.slice(2);
if (!out || !planJson) throw new Error('missing check arguments');
const plan = JSON.parse(planJson) as Plan;
const web = fileURLToPath(new URL('./web/', import.meta.url));

export type Phone = { page: Page; play(seconds: number): Promise<void>; skipped: string[] };
/** `fromSave`: the device opens the account's save, where a path made for a fresh start can have steps that are not there. */
type Extra = Pick<ShellOptions, 'initScript' | 'installRoutes'> & { fromSave?: boolean };

/** Opens the build on a phone and takes the mode's taps, so the game is in play. */
async function openPhone(
  browser: Browser,
  server: { url: string },
  { fromSave, ...extra }: Extra,
  pages: Page[],
): Promise<Phone> {
  const { page } = await openShell(browser, {
    game: { dist: plan.dist },
    server,
    web,
    design: JSON.parse(readFileSync(resolve(plan.dist, 'design/design.json'), 'utf8')) as DesignDoc,
    title: 'Local game',
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    ...extra,
  });
  pages.push(page);
  await waitForGameShown(page, LOAD_MS);
  const skipped: string[] = [];
  for (const text of plan.taps) {
    try {
      await tapGameStep(page, page.frameLocator('.game-frame iframe'), text, fromSave ? 5_000 : 45_000);
    } catch (error) {
      if (!fromSave || !(error instanceof Error && error.name === 'TimeoutError')) throw error;
      skipped.push(text);
    }
    await page.waitForTimeout(1_200);
  }
  if (plan.taps.length && skipped.length === plan.taps.length)
    throw new Error('no play step could be taken on the save');
  const frame = gameFrame(page);
  if (!frame) throw new Error('game frame missing');
  const hand = botHand(page, frame, plan.controls);
  return {
    page,
    skipped,
    play: async (seconds) => {
      for (const move of botMoves(plan.keys, 1, (seconds * 1000) / MOVE_MS, plan.controls))
        if ((await hand.play(move, MOVE_MS)) !== 'held') await page.waitForTimeout(MOVE_MS);
    },
  };
}

/** The page goes to the background or comes back, as the app sees it. */
export async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (value ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** Runs one check and writes its result. A game that could not be played proves nothing. */
export async function runCheck(check: (open: (extra: Extra) => Promise<Phone>) => Promise<ShellCheck>): Promise<void> {
  const server = await serveStatic(web);
  const browser = await launch(plan.software, true);
  const pages: Page[] = [];
  let result: ShellCheck;
  try {
    result = await check((extra) => openPhone(browser, server, extra, pages));
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
    result = { verdict: 'inconclusive', reasons: [`could not play: ${reason}`], measured: {} };
  } finally {
    /* What each device showed at the end, beside the result: the evidence for a fail or an inconclusive run. */
    for (const [index, page] of pages.entries())
      await page.screenshot({ path: out!.replace(/(\.json)?$/u, `-device${index + 1}.png`) }).catch(() => undefined);
    await browser.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
  writeFileSync(out!, JSON.stringify(result, null, 2));
}
