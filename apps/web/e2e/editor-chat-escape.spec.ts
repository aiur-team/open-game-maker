import { expect, test } from '@playwright/test';
import { closesChat, openConversation, openShell } from './support/editor-shell';

test('Escape folds the open chat back to the message bar and leaves the focus in it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openShell(page, 'Goblin Cellar');
  const chat = page.locator('#edit-chat');
  const field = chat.locator('aiur-composer textarea');
  const minimise = page.getByRole('button', { name: closesChat });

  await openConversation(page);
  await expect(minimise).toBeVisible();
  await field.press('Escape');
  await expect(chat).toHaveClass(/library-composer/);
  await expect(field).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toHaveCount(0);

  /* From the X, which goes with the conversation. */
  await openConversation(page);
  await minimise.focus();
  await page.keyboard.press('Escape');
  await expect(chat).toHaveClass(/library-composer/);
  await expect(field).toBeFocused();
});
