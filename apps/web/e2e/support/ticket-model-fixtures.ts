import { expect, type Locator, type Page } from '@playwright/test';

import { gameId } from './ticket-detail-fixtures';

const options = [
  { backend: 'claude', models: ['opus-5-5', 'fable', 'sonnet-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { backend: 'codex', models: ['gpt-6.1-terra', 'gpt-6.1-mini'], efforts: ['low', 'medium', 'high', 'xhigh'] },
];

// #2158: ticket 12's own model, class and effort (SettingsModels2158 page="ticket"); returns each saved pick.
export async function installTicketModel(page: Page): Promise<unknown[]> {
  const picked: unknown[] = [];
  let value: unknown = { backend: 'claude', model: 'opus-5-5', effort: 'high' };
  await page.route(`**/api/v1/games/${gameId}/tickets/12/model*`, async (route) => {
    if (route.request().method() === 'PUT') picked.push((value = route.request().postDataJSON()));
    await route.fulfill({
      json: {
        value,
        effort: null,
        default: { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' },
        options,
        editable: true,
      },
    });
  });
  return picked;
}

// Switching the model keeps the effort step; a five-step effort list sits in a select.
export async function pickTicketModel(dialog: Locator, picked: unknown[]) {
  const line = dialog.locator('[data-part="ticket-summary"]');
  await dialog.getByRole('button', { name: 'Codex' }).click();
  await expect(line).toContainText('runs on Codex gpt-6.1-terra · high.');
  expect(picked).toEqual([{ backend: 'codex', model: 'gpt-6.1-terra', effort: 'high' }]);
  await dialog.getByRole('button', { name: 'Claude' }).click();
  await dialog.getByRole('combobox', { name: 'Effort' }).selectOption('max');
  await expect(line).toContainText('runs on Claude opus-5-5 · max.');
}
