type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

/** The review page's preview cards. Builds before the "Task" wording call them "Preview for ticket …". */
export const previewCards = 'section[aria-label^="Preview for "]';

/** Start every preview's game and wait until each one shows or fails. True when one did not load. */
export async function previewFailed(page: Page, timeout: number): Promise<boolean> {
  // A card names its state itself; earlier builds name it on the game's box, which plays without a press.
  const settled = (states: string[]) =>
    page.waitForFunction(
      ({ cards, states }) =>
        Array.from(document.querySelectorAll(cards)).every((card) => {
          const named = card.matches('[data-qa-preview-state]') ? card : card.querySelector('[data-qa-preview-state]');
          return states.includes(named?.getAttribute('data-qa-preview-state') ?? '');
        }),
      { cards: previewCards, states },
      { timeout },
    );
  await settled(['playable', 'ready', 'error', 'unchecked']);
  for (const card of await page.locator(previewCards).all())
    if ((await card.getAttribute('data-qa-preview-state')) === 'playable')
      await card.getByRole('button', { name: 'Play', exact: true }).click();
  await settled(['ready', 'error', 'unchecked']);
  return (await page.locator('[data-qa-preview-state="error"]').count()) > 0;
}
