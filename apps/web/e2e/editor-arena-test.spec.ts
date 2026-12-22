import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';

test('keeps the words of a choice whole in the narrowest panel', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openShell(page, 'The House of Loki');
  await page.getByRole('button', { name: 'Tuning', exact: true }).click();
  const options = page.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('button');
  await expect(options).toHaveText(['Easy', 'Normal', 'Hard']);
  const lines = await options.evaluateAll((buttons) =>
    buttons.map((button) => {
      const text = document.createRange();
      text.selectNodeContents(button);
      return new Set([...text.getClientRects()].map(({ top }) => Math.round(top))).size;
    }),
  );
  expect(lines).toEqual([1, 1, 1]);
});
