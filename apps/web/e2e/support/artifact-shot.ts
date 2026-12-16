import process from 'node:process';

import type { Page, PageScreenshotOptions } from '@playwright/test';

// A screenshot kept only for people to look at. CI uploads no browser-test output, and with software
// rendering of the glass these took 25-40 s each, about 18 min of test time per run (#3057). Set
// OGM_E2E_SHOTS=1 to capture them on CI; locally they are always written.
export async function artifactShot(page: Page, options: PageScreenshotOptions = {}): Promise<void> {
  // eslint-disable-next-line no-restricted-properties -- test-only switch for artifact capture.
  if (process.env.CI && process.env.OGM_E2E_SHOTS !== '1') return;
  await page.screenshot(options);
}
