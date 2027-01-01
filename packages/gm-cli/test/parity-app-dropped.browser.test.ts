import { expect, it } from 'vitest';

import { launch } from '@ogm/gm-verify';
import { trackAppRequests } from '../src/look/parity-app-live.js';

it('lets the app drop a question to the catalogue, but not lose its answer', async () => {
  const browser = await launch(true, true);
  try {
    for (const reason of ['aborted', 'connectionreset'] as const) {
      const page = await browser.newPage();
      const errors = new Set<string>();
      const finish = trackAppRequests(page, errors);
      await page.route('**/api/catalog/browser', (route) => route.abort(reason));
      await page.setContent('<p>fixture</p>');
      await page.evaluate(() =>
        fetch('http://127.0.0.1:9/api/catalog/browser', { method: 'POST', body: 'music' }).catch(() => {}),
      );
      finish();
      expect([...errors]).toEqual(reason === 'aborted' ? [] : ['app request failed: /api/catalog/browser']);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
