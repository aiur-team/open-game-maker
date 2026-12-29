import { healthMenuError } from './qa-health-check.js';
import { reachTitle } from './qa-title.js';

type Page = Parameters<typeof reachTitle>[0];

/** The app's own Menu button. A game may draw a button of that name too, which carries its action. */
export const hostMenuButton = (page: Page) =>
  page.getByRole('button', { name: 'Menu', exact: true }).and(page.locator(':not([data-action])'));

/**
 * The app's Menu button must show over the game and take a tap. A stored match can come back under the app's menu, which
 * takes that button's place, so this leaves the match first; the button alone gives the verdict. A game without a title
 * has no first step.
 */
export async function checkHostMenu(
  page: Page,
  first: string | undefined,
  pastDeadline: () => boolean,
  { titleMs = 45_000, tapMs = 30_000 } = {},
): Promise<void> {
  await reachTitle(page, first, titleMs);
  const menu = hostMenuButton(page);
  if (!(await menu.isVisible())) throw new Error('the host menu button is missing');
  await menu.tap({ trial: true, timeout: tapMs }).catch((error: unknown) => {
    throw healthMenuError(error, pastDeadline());
  });
}
