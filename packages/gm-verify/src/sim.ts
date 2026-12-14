import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { launch, openGame } from './browser.js';
import { pageExceededMemory } from './browser-scope.js';
import type { InputScript } from './inputs.js';
import type { Browser } from 'playwright';

import {
  checkScenario,
  numericProbes,
  pacingSummary,
  probeCsv,
  probePlotSvg,
  traceProbes,
  type PacingSummary,
} from './probe-trace.js';
import { scenarioUrl } from './run.js';
import { acquireSlot, type SemaphoreOptions } from './semaphore.js';

export type SimOptions = {
  /** The served game build. */
  url: string;
  outDir: string;
  seconds: number;
  scenario?: string;
  seed?: number;
  /** Probe names to plot; every numeric probe when absent. */
  probes?: string[];
  /** Logical inputs replayed on their tick, as `gm run --inputs`. */
  inputs?: InputScript;
  software: boolean;
  slots?: SemaphoreOptions;
  readyTimeoutMs?: number;
  /** Whole-run limit; default ten minutes plus the simulated time. */
  timeoutMs?: number;
};

export type SimResult = {
  csv: string;
  plot: string;
  ticks: number;
  plotted: string[];
  pacing: PacingSummary;
  /** What could not be checked (an older SDK cannot say which scenario started). */
  unchecked: string[];
};

export const SIM_RESULT = 'sim.json';

/**
 * A pacing and economy run: boots the build bare at the phone size (in a scenario, seeded), steps it tick by tick for
 * `seconds` as fast as the page allows, and writes `sim.csv` (every probe per tick), `sim.svg` (a plot of the numeric
 * probes over time) and `sim.json` (this result, with the pacing summary).
 */
export async function simulate(options: SimOptions): Promise<SimResult> {
  const slot = await acquireSlot(options.slots);
  const timeoutMs = options.timeoutMs ?? 10 * 60_000 + options.seconds * 1000;
  let browser: Browser | undefined;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void browser?.close();
  }, timeoutMs);
  try {
    browser = await launch(options.software);
    const game = await openGame(browser, scenarioUrl(options.url, options.scenario, options.seed), {
      viewport: 'phone',
      tier: 'mobile',
      readyTimeoutMs: options.readyTimeoutMs,
    });
    try {
      const unchecked = (await checkScenario(game.hooks, options.scenario)) ? [] : ['scenario started'];
      const rows = await traceProbes(game.hooks, options.seconds, options.inputs);
      const plotted = numericProbes(rows, options.probes);
      mkdirSync(options.outDir, { recursive: true });
      writeFileSync(join(options.outDir, 'sim.csv'), probeCsv(rows));
      writeFileSync(join(options.outDir, 'sim.svg'), probePlotSvg(rows, plotted));
      const result: SimResult = {
        csv: 'sim.csv',
        plot: 'sim.svg',
        ticks: rows.length,
        plotted,
        pacing: pacingSummary(rows),
        unchecked,
      };
      writeFileSync(join(options.outDir, SIM_RESULT), `${JSON.stringify(result, null, 2)}\n`);
      if (browser && (await pageExceededMemory(browser))) throw new Error('page exceeded 4 GB');
      return result;
    } finally {
      await game.close().catch(() => {});
    }
  } catch (error) {
    if (browser && (await pageExceededMemory(browser))) throw new Error('page exceeded 4 GB', { cause: error });
    throw timedOut ? new Error(`gm sim timed out after ${timeoutMs} ms`) : error;
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => {});
    slot.release();
  }
}
