import type { Page } from 'playwright';

/** Resolve reserved host tap steps without searching inside the game iframe. */
export function hostControl(page: Page, text: string) {
  if (!text.startsWith('host:')) return undefined;
  const action = text.slice(5);
  /* Takes the name that OGM's text entry shows. */
  if (action === 'done')
    return page.locator('dialog[data-gm-text-entry][open]').getByRole('button', { name: 'Done', exact: true });
  if (action !== 'confirm' && action !== 'cancel') throw new Error(`unknown host control: ${action}`);
  const name = action === 'confirm' ? /^confirm$/i : /^(cancel|back)$/i;
  return page.getByRole('button', { name }).and(page.locator('button[data-action]')).filter({ visible: true }).first();
}
