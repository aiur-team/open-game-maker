import { existsSync } from 'node:fs';

import { chromium, expect, test, webkit } from '@playwright/test';

import { runCdpSequence } from './touch-fuzz.cdp.js';
import { openFuzzSession, runDomSequence } from './touch-fuzz.driver.js';
import {
  formatSequence,
  generateSequence,
  shrinkSequence,
  type FuzzStep,
  type LayoutName,
} from './touch-fuzz.generator.js';

/*
 * Lost-lift promise checked by this fuzzer (from packages/host/src/control-areas.ts):
 * When a lift never arrives, a button, stick or D-pad may stay held until the page receives a touch event that
 * reports fewer fingers than controls held, or a new page state (hidden, menu, redraw). After that, nothing may stay
 * held once no finger is down, and the next tap on every button must press once and release once.
 */

function readEnv(name: string): string | undefined {
  // eslint-disable-next-line no-restricted-properties
  return process.env[name];
}

async function launchEngine(engine: typeof chromium | typeof webkit, ci: boolean) {
  if (engine === webkit) {
    if (!ci && !existsSync(webkit.executablePath())) return undefined;
    try {
      return await webkit.launch({ headless: true, args: [] });
    } catch (error) {
      if (ci) throw error;
      return undefined;
    }
  }
  return chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--disable-gpu'] });
}

function seedList(defaultCount: number): number[] {
  const one = readEnv('TOUCH_FUZZ_SEED');
  if (one !== undefined) return [Number(one)];
  const count = readEnv('TOUCH_FUZZ_COUNT');
  const from = Number(readEnv('TOUCH_FUZZ_FROM') ?? 1);
  return Array.from({ length: count ? Number(count) : defaultCount }, (_, index) => from + index);
}

const layoutFilter = readEnv('TOUCH_FUZZ_LAYOUT') as LayoutName | undefined;

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} touch controls fuzz: no stuck button, stick, or direction`, async ({ baseURL }) => {
    test.setTimeout(300_000);
    const ci = Boolean(readEnv('CI'));
    const browser = await launchEngine(engine, ci);
    test.skip(!browser, `${engine.name()} cannot launch on this host`);
    try {
      const session = await openFuzzSession(browser!, baseURL, false);
      for (const seed of seedList(500)) {
        const seq = generateSequence(seed, layoutFilter);
        const failure = await runDomSequence(session, seq);
        if (failure !== null) {
          const shrunk = await shrinkSequence(seq, (candidate) => runDomSequence(session, candidate), failure);
          expect(
            shrunk.reason,
            `Touch fuzz failure on ${engine.name()}:\n${formatSequence(shrunk.seq)}\nReason: ${shrunk.reason}`,
          ).toBeNull();
          return;
        }
      }
    } finally {
      await browser!.close();
    }
  });
}

/* Seeds 6 and 34 and the two-step case found a stick and a D-pad held for good (#4156); 843, a tap pressing the far side. */
test('touch controls regressions: a stick or D-pad with a lost lift lets go', async ({ baseURL }) => {
  const browser = await launchEngine(chromium, Boolean(readEnv('CI')));
  try {
    const down: FuzzStep = { kind: 'down-control', finger: 0, angle: 0 };
    const session = await openFuzzSession(browser!, baseURL, false);
    for (const layout of ['diamond', 'dpad'] as const) {
      const again: FuzzStep[] = [
        down,
        { kind: 'lost-lift', finger: 0, mode: 'silent' },
        down,
        { kind: 'lift', finger: 0, delivery: 'captured' },
      ];
      expect(
        await runDomSequence(session, { seed: 0, layout, orientation: 'portrait', steps: again }),
        layout,
      ).toBeNull();
    }
    for (const seed of [6, 34, 843])
      expect(await runDomSequence(session, generateSequence(seed)), `seed ${seed}`).toBeNull();
    const native = await openFuzzSession(browser!, baseURL, true);
    for (const seed of [6, 34, 843])
      expect(await runCdpSequence(native, generateSequence(seed)), `seed ${seed}`).toBeNull();
  } finally {
    await browser!.close();
  }
});

test('chromium native touch fuzz (CDP): no stuck button, stick, or direction', async ({ baseURL }) => {
  test.setTimeout(300_000);
  const browser = await launchEngine(chromium, Boolean(readEnv('CI')));
  try {
    const session = await openFuzzSession(browser!, baseURL, true);
    for (const seed of seedList(80)) {
      const seq = generateSequence(seed, layoutFilter);
      const failure = await runCdpSequence(session, seq);
      if (failure !== null) {
        const shrunk = await shrinkSequence(seq, (candidate) => runCdpSequence(session, candidate), failure);
        expect(
          shrunk.reason,
          `Native touch fuzz failure on chromium:\n${formatSequence(shrunk.seq)}\nReason: ${shrunk.reason}`,
        ).toBeNull();
        return;
      }
    }
  } finally {
    await browser!.close();
  }
});
