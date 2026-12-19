import { expect, type Locator, type Page } from '@playwright/test';

import { artifactShot } from './artifact-shot';

/** Kevin 2026-12-17 ("where is there duplicate chat?"): Live voice's transcript is the only chat on screen. */
export async function startVoiceTranscriptAlone(page: Page, talkLive: Locator, reply: string, still: string) {
  const live = page.getByRole('dialog', { name: 'Live voice' });
  const composer = page.locator('aiur-composer');
  await talkLive.click();
  await expect(live.getByText(reply)).toBeVisible();
  await expect(composer).toBeHidden();
  await expect(page.getByText(reply)).toHaveCount(2);
  await expect(page.getByText(reply).filter({ visible: true })).toHaveCount(1);
  await artifactShot(page, { path: still, scale: 'css' });
  await live.getByRole('button', { name: 'Back to chat' }).click();
  await expect(composer).toBeVisible();
}
