type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Response = Awaited<ReturnType<Page['waitForResponse']>>;

export type AppRoute = 'activity' | 'energy' | 'review';

/** The review page's preview cards. Builds before the "Task" wording call them "Preview for ticket …". */
export const previewCards = 'section[aria-label^="Preview for "]';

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
      ready: '.activity-content .activity-card:not(.activity-error), .activity-content .ogm-glass-empty-state',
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
  try {
    const reads = target.reads.map((expected) => {
      const wanted = new URL(expected, origin);
      return page.waitForResponse(
        (response: Response) => {
          const url = new URL(response.url());
          return (
            response.request().method() === 'GET' &&
            url.origin === wanted.origin &&
            url.pathname === wanted.pathname &&
            [...wanted.searchParams].every(([key, value]) => url.searchParams.get(key) === value)
          );
        },
        { timeout },
      );
    });
    const [navigation, ...responses] = await Promise.allSettled([
      page.goto(`${origin}${target.path}`, { waitUntil: 'domcontentloaded', timeout }),
      ...reads,
    ]);
    if (navigation.status !== 'fulfilled' || !navigation.value?.ok()) errors.push(`${target.path}: page did not load`);
    for (const [index, result] of responses.entries()) {
      if (result.status !== 'fulfilled') {
        errors.push(`${target.path}: required read ${index + 1} did not finish`);
        continue;
      }
      const response = result.value;
      // This QA creator is not the instance owner, so the owner-only Commands feed deliberately answers 403.
      const ownerOnlyFeed = screen === 'review' && target.reads[index]?.endsWith('/commands');
      const denial = ownerOnlyFeed && response?.status() === 403 ? await response.json().catch(() => null) : null;
      const allowed = ownerOnlyFeed ? response?.status() === 403 && denial?.error === 'forbidden' : response?.ok();
      if (!allowed) errors.push(`${target.path}: required read ${index + 1} returned ${response?.status()}`);
    }
    if (errors.length) return errors;
    // Allow follow-on reads and their UI updates to settle before judging a screen that may already have rows.
    await page.waitForLoadState('networkidle', { timeout });
    await page
      .locator(`${target.ready}, [role="alert"], a[href*="reauth=1"]`)
      .first()
      .waitFor({ state: 'visible', timeout });
    if (await page.locator('[role="alert"]:visible, a[href*="reauth=1"]:visible').count())
      errors.push(`${target.path}: screen shows an error or requests sign-in`);
    if (!(await page.locator(target.ready).first().isVisible()))
      errors.push(`${target.path}: screen did not finish loading`);
    if (screen === 'activity' && (await page.getByText('Loading activity…').isVisible()))
      errors.push(`${target.path}: activity is still loading`);
    if (screen === 'energy' && !(await page.getByRole('region', { name: 'Gas' }).isVisible()))
      errors.push(`${target.path}: gas balance is missing`);
    if (screen === 'review' && !errors.length) {
      // A card names its state itself; earlier builds name it on the game's box, which plays without a press.
      const settled = (states: string[]) =>
        page.waitForFunction(
          ({ cards, states }) =>
            Array.from(document.querySelectorAll(cards)).every((card) => {
              const named = card.matches('[data-qa-preview-state]')
                ? card
                : card.querySelector('[data-qa-preview-state]');
              return states.includes(named?.getAttribute('data-qa-preview-state') ?? '');
            }),
          { cards: previewCards, states },
          { timeout: previewTimeout },
        );
      await settled(['playable', 'ready', 'error', 'unchecked']);
      for (const card of await page.locator(previewCards).all())
        if ((await card.getAttribute('data-qa-preview-state')) === 'playable')
          await card.getByRole('button', { name: 'Play', exact: true }).click();
      await settled(['ready', 'error', 'unchecked']);
      if (await page.locator('[data-qa-preview-state="error"]').count())
        errors.push(`${target.path}: a preview game did not load`);
      if (await page.locator('[role="alert"]:visible, a[href*="reauth=1"]:visible').count())
        errors.push(`${target.path}: screen shows an error or requests sign-in`);
    }
    if (screen === 'review' && (await page.getByText('The game did not load.', { exact: true }).first().isVisible()))
      if (!errors.includes(`${target.path}: a preview game did not load`))
        errors.push(`${target.path}: a preview game did not load`);
  } catch {
    errors.push(`${target.path}: page or required reads did not finish`);
  }
  return errors;
}
