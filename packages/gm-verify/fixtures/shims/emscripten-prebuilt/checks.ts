import type { Page } from 'playwright';
import { expect, test } from 'vitest';

import type { ShimSaveSample } from '../../../src/shims/conformance.js';

type OpenPage = () => Promise<{ page: Page; external: string[]; errors: string[] }>;

async function start(page: Page, sample: ShimSaveSample) {
  expect(await page.evaluate((value) => window.ogmEmscriptenFixtureHost.restore(value), sample)).toBe(true);
  await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
  await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1));
}

async function seedCheckpoint(page: Page) {
  await page.evaluate(() => window.ogmEmscriptenFixtureHost.writeSave([4, 5, 6]));
  const prior = await page.evaluate(() => window.ogmEmscriptenFixtureHost.checkpoint());
  expect(prior.bytes).toEqual([4, 5, 6]);
}

async function waitForAudio(page: Page, state: 'running' | 'suspended') {
  await page.waitForFunction(
    async (value) => (await window.ogmEmscriptenFixtureHost.observe()).audioState === value,
    state,
    {
      timeout: 5000,
    },
  );
}

async function waitForRms(page: Page, minimum: number, maximum: number) {
  await page.waitForFunction(
    ([min, max]) => {
      const rms = window.ogmEmscriptenFixtureHost.audioRms();
      return rms >= min && rms <= max;
    },
    [minimum, maximum],
    { timeout: 5000 },
  );
  return page.evaluate(() => window.ogmEmscriptenFixtureHost.audioRms());
}

export function registerRuntimeRegressionChecks(openPage: OpenPage, sample: ShimSaveSample) {
  test('mirrors a real audio signal at host volume and silences it on mute and pause', async () => {
    const { page, external, errors } = await openPage();
    try {
      await start(page, sample);
      await waitForAudio(page, 'running');
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.setVolume(1, false));
      const full = await waitForRms(page, 0.25, 0.45);
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.setVolume(0.25, false));
      const quarter = await waitForRms(page, full * 0.2, full * 0.3);
      expect(quarter / full).toBeGreaterThan(0.2);
      expect(quarter / full).toBeLessThan(0.3);
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.setVolume(0.25, true));
      await waitForRms(page, 0, 0.001);
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.setVolume(0.25, false));
      await waitForRms(page, full * 0.2, full * 0.3);
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.escape());
      await waitForAudio(page, 'suspended');
      await waitForRms(page, 0, 0.001);
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.resume());
      await waitForAudio(page, 'running');
      await waitForRms(page, full * 0.2, full * 0.3);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.violations())).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test.each(['capture', 'suspend'] as const)(
    'returns a newly written save on immediate %s before the debounce',
    async (mode) => {
      const { page, external, errors } = await openPage();
      try {
        await start(page, sample);
        await seedCheckpoint(page);
        const result = await page.evaluate(
          (mode) =>
            mode === 'capture'
              ? window.ogmEmscriptenFixtureHost.writeThenCapture([9, 8, 7])
              : window.ogmEmscriptenFixtureHost.writeThenSuspend([9, 8, 7]),
          mode,
        );
        expect(result.save).toEqual({ ...sample, bytes: [9, 8, 7] });
        expect(result.elapsed).toBeLessThan(500);
        expect(external).toEqual([]);
        expect(errors).toEqual([]);
      } finally {
        await page.close();
      }
    },
  );

  test('does not retrigger checkpoints when the save snapshot closes its read-only stream', async () => {
    const { page, external, errors } = await openPage();
    try {
      await start(page, sample);
      await seedCheckpoint(page);
      const count = await page.evaluate(() => window.ogmEmscriptenFixtureHost.saveCount());
      await page.waitForTimeout(1200);
      expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.saveCount())).toBe(count);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test('posts a pending save before pagehide tears down the engine and the host receives it', async () => {
    const { page, external, errors } = await openPage();
    try {
      await start(page, sample);
      await seedCheckpoint(page);
      const result = await page.evaluate(() => window.ogmEmscriptenFixtureHost.writeThenPagehide([9, 8, 7]));
      expect(result.save).toEqual({ ...sample, bytes: [9, 8, 7] });
      expect(result.elapsed).toBeLessThan(500);
      expect(result.posted).toBeLessThanOrEqual(result.disposed);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
