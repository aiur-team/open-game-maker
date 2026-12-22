import { answerTo, followRequests, type Page } from './qa-page-requests.js';

export type AppRoute = 'activity' | 'energy' | 'review';

/** Recreate the sign-in cookie without exposing it to page scripts. */
export function qaAppCookie(origin: string, name: string, value: string) {
  return {
    name,
    value,
    url: origin,
    httpOnly: true,
    secure: new URL(origin).protocol === 'https:',
    sameSite: 'Lax' as const,
  };
}

/** Check the actual page as well as the reads it needs; a blank or still-loading page cannot pass. */
export async function checkAppRoute(
  page: Page,
  origin: string,
  gameId: string,
  screen: AppRoute,
  timeout = 60_000,
  previewTimeout = 100_000,
): Promise<string[]> {
  const game = encodeURIComponent(gameId);
  const routes = {
    activity: {
      path: '/all/activity',
      // Workers and completed tickets come from the aiur tracker, which can be off; the screen still loads without them.
      reads: [`/api/v1/jobs?gameId=${game}`, `/api/v1/games/${game}/review-rounds`],
      // A task on a phone, a task in the desktop table, or the words that there are none.
      ready: '.activity-content :is(.activity-work-item, .activity-table-ticket, .ogm-glass-empty-state)',
    },
    energy: {
      path: '/settings/energy',
      reads: ['/api/v1/energy'],
      ready: '[role="region"][aria-label="Minerals"]',
    },
    review: {
      // The short-link route resolves an ID to its current slug, including collision suffixes and renames.
      path: `/${game}/review`,
      reads: [
        `/api/v1/games/${game}/previews`,
        `/api/v1/games/${game}/review-rounds`,
        `/api/v1/games/${game}/commands`,
      ],
      ready:
        '.review-screen-body .review-deck, .review-screen-body .review-rows, .review-screen-body .review-screen-state[role="status"]',
    },
  } satisfies Record<AppRoute, { path: string; reads: string[]; ready: string }>;
  const target = routes[screen];
  const errors: string[] = [];
  page.on('pageerror', () => errors.push(`${target.path}: page error`));
  const requests = followRequests(page);
  let wanted: string = target.ready;
  try {
    const reads = target.reads.map((read) => answerTo(page, new URL(read, origin), timeout));
    const [navigation, ...responses] = await Promise.allSettled([
      page.goto(`${origin}${target.path}`, { waitUntil: 'domcontentloaded', timeout }),
      ...reads,
    ]);
    if (navigation.status !== 'fulfilled' || !navigation.value?.ok()) errors.push(`${target.path}: page did not load`);
    for (const [index, result] of responses.entries()) {
      if (result.status !== 'fulfilled') {
        errors.push(`${target.path}: required read ${target.reads[index]} did not finish`);
        continue;
      }
      const response = result.value;
      // This QA creator is not the instance owner, so the owner-only Commands feed deliberately answers 403.
      const ownerOnlyFeed = screen === 'review' && target.reads[index]?.endsWith('/commands');
      const denial = ownerOnlyFeed && response?.status() === 403 ? await response.json().catch(() => null) : null;
      const allowed = ownerOnlyFeed ? response?.status() === 403 && denial?.error === 'forbidden' : response?.ok();
      if (!allowed) errors.push(`${target.path}: required read ${target.reads[index]} returned ${response?.status()}`);
    }
    if (errors.length) return errors;
    await page
      .locator(`${target.ready}, [role="alert"], a[href*="reauth=1"]`)
      .first()
      .waitFor({ state: 'visible', timeout });
    // Allow follow-on reads and their UI updates to settle before judging a screen that may already have rows.
    wanted = 'its other requests';
    await requests.settle(timeout);
    if (await page.locator('[role="alert"]:visible, a[href*="reauth=1"]:visible').count())
      errors.push(`${target.path}: screen shows an error or requests sign-in`);
    if (!(await page.locator(target.ready).first().isVisible()))
      errors.push(`${target.path}: screen did not finish loading`);
    if (screen === 'activity' && (await page.getByText('Loading activity…').isVisible()))
      errors.push(`${target.path}: activity is still loading`);
    if (screen === 'energy' && !(await page.getByRole('region', { name: 'Gas' }).isVisible()))
      errors.push(`${target.path}: gas balance is missing`);
    if (screen === 'review' && !errors.length) {
      wanted = 'its preview games';
      await page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll('section[aria-label^="Preview for ticket "]')).every((preview) => {
            const frame = preview.querySelector('.review-deck-playable-frame');
            return ['ready', 'error', 'unchecked'].includes(
              frame?.parentElement?.getAttribute('data-qa-preview-state') ?? '',
            );
          }),
        undefined,
        { timeout: previewTimeout },
      );
      if (await page.locator('[data-qa-preview-state="error"]').count())
        errors.push(`${target.path}: a preview game did not load`);
      if (await page.locator('[role="alert"]:visible, a[href*="reauth=1"]:visible').count())
        errors.push(`${target.path}: screen shows an error or requests sign-in`);
    }
    if (screen === 'review' && (await page.getByText('The game did not load.', { exact: true }).first().isVisible()))
      if (!errors.includes(`${target.path}: a preview game did not load`))
        errors.push(`${target.path}: a preview game did not load`);
  } catch {
    errors.push(`${target.path}: page or required reads did not finish; waited for ${wanted}${requests.open()}`);
  }
  return errors;
}
