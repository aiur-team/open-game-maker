import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkAppRoute, qaAppCookie, type AppRoute } from '../src/qa-app-routes.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
const origin = 'http://app.example.test';
const game = 'qa-game';
const requests: Record<AppRoute, string[]> = {
  // The aiur tracker reads (workers, completed tickets) are absent: the screen must pass while aiur is off.
  activity: [`/api/v1/jobs?gameId=${game}`, `/api/v1/games/${game}/review-rounds?activity=1`],
  energy: ['/api/v1/energy'],
  review: [`/api/v1/games/${game}/previews`, `/api/v1/games/${game}/review-rounds`, `/api/v1/games/${game}/commands`],
};
const content: Record<AppRoute, string> = {
  activity: '<main class="activity-content"><div class="ogm-glass-empty-state">Nothing running</div></main>',
  energy:
    '<main><div role="region" aria-label="Minerals">Minerals</div><div role="region" aria-label="Gas">Gas</div></main>',
  review: '<main class="review-screen-body"><p class="review-screen-state" role="status">No reviews</p></main>',
};
const paths: Record<AppRoute, string> = {
  activity: '/all/activity',
  energy: '/settings/energy',
  review: `/${game}/review`,
};
/** Preview cards that start their game on a press, each ending in the given state. */
const cards = (...ends: ('ready' | 'error' | 'loading')[]) => {
  const sections = ends.map(
    (end, index) => `<section class="review-deck" aria-label="Preview for task ${index + 12}"
      data-qa-preview-state="playable"><button onclick="const card = this.parentElement;
        card.dataset.qaPreviewState = 'loading';
        setTimeout(() => { card.dataset.qaPreviewState = '${end}'; }, 500)">Play</button></section>`,
  );
  return `<main class="review-screen-body">${sections.join('')}</main>`;
};
let browser: Browser;

beforeAll(async () => {
  const { launch } = await import('@ogm/gm-verify');
  // eslint-disable-next-line no-restricted-properties
  browser = await launch(process.env.GM_VERIFY_SOFTWARE_GL === '1');
}, 60_000);
afterAll(async () => browser?.close());

async function run(
  screen: AppRoute,
  failure?:
    | 'alert'
    | 'late-alert'
    | 'request'
    | 'blank'
    | 'command-error'
    | 'command-forbidden'
    | 'command-unexpected-denial'
    | 'command-allowed'
    | 'preview-error'
    | 'preview-delayed-error'
    | 'preview-delayed-ready'
    | 'preview-delayed-alert'
    | 'preview-missing-frame'
    | 'preview-stuck'
    | 'card-stuck'
    | 'slow-history'
    | 'slow-start-and-history',
  loaded = content[screen],
) {
  const context = await browser.newContext();
  await context.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/commands') && failure === 'command-error')
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    if (url.pathname.endsWith('/commands') && failure === 'command-forbidden')
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden"}' });
    if (url.pathname.endsWith('/commands') && failure === 'command-unexpected-denial')
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"other"}' });
    if (url.pathname.endsWith('/commands') && failure !== 'command-allowed' && failure !== 'request')
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden"}' });
    // Finished tasks that never arrive; the token must not reach the deploy log.
    if (url.pathname.endsWith('/tickets/completed')) return;
    if (url.pathname.startsWith('/api/'))
      return route.fulfill({ status: failure === 'request' ? 503 : 200, contentType: 'application/json', body: '{}' });
    if (url.pathname !== paths[screen]) return route.fulfill({ status: 404, body: 'wrong screen' });
    const rendered =
      failure === 'preview-missing-frame'
        ? '<main class="review-screen-body"><section class="review-deck" aria-label="Preview for ticket 12">Missing frame</section></main>'
        : failure === 'preview-delayed-error' ||
            failure === 'preview-delayed-ready' ||
            failure === 'preview-delayed-alert' ||
            failure === 'preview-stuck'
          ? '<main class="review-screen-body"><section class="review-deck" aria-label="Preview for ticket 12"><div class="review-deck-playable" data-qa-preview-state="loading"><div class="review-deck-playable-frame">Loading</div></div></section></main>'
          : failure === 'preview-error'
            ? '<main class="review-screen-body"><div class="review-deck"><p role="status">The game did not load.</p></div></main>'
            : failure === 'alert'
              ? '<p role="alert">The screen could not be loaded</p>'
              : failure === 'blank'
                ? ''
                : loaded;
    const history = failure === 'slow-history' || failure === 'slow-start-and-history';
    const late = failure === 'late-alert' ? '<p role="alert">A later read failed</p>' : '';
    // A busy machine: the browser already calls the network quiet, because the app hasn't asked for anything yet.
    const start = failure === 'slow-start-and-history' ? 1_000 : 0;
    const html = `<!doctype html><body><script>
      new Promise((resolve) => setTimeout(resolve, ${start}))
        .then(() => Promise.all(${JSON.stringify(requests[screen])}.map((url) => fetch(url))))
        .then(() => { document.body.innerHTML = ${JSON.stringify(rendered)};
          if (${history}) void fetch('/api/v1/games/${game}/tickets/completed?token=secret');
          if (${Boolean(late)}) setTimeout(() => { document.body.innerHTML += ${JSON.stringify(late)}; }, 250);
          if (${failure === 'preview-delayed-alert'}) setTimeout(() => {
            document.body.insertAdjacentHTML('beforeend', '<p role="alert">A review read failed</p>');
          }, 1500);
          if (${failure === 'preview-delayed-error' || failure === 'preview-delayed-ready' || failure === 'preview-delayed-alert'}) setTimeout(() => {
            const preview = document.querySelector('[data-qa-preview-state]');
            preview.dataset.qaPreviewState = ${JSON.stringify(failure === 'preview-delayed-error' ? 'error' : 'ready')};
            if (${failure === 'preview-delayed-error'}) preview.innerHTML += '<p role="status">The game did not load.</p>';
          }, 5000);
        });
    </script></body>`;
    return route.fulfill({ status: 200, contentType: 'text/html', body: html });
  });
  try {
    const page = await context.newPage();
    const previewTimeout = failure?.endsWith('-stuck') || failure === 'preview-missing-frame' ? 3_000 : 30_000;
    return await checkAppRoute(
      page,
      origin,
      game,
      screen,
      failure === 'blank' || failure?.endsWith('history') ? 2_000 : 15_000,
      previewTimeout,
    );
  } finally {
    await context.close();
  }
}

describe('the post-deploy screen checks', () => {
  it('keeps the QA session inaccessible to page scripts', async () => {
    const context = await browser.newContext();
    try {
      await context.addCookies([qaAppCookie(origin, 'qa_session', 'test-session')]);
      let sentCookie = '';
      await context.route(`${origin}/**`, async (route) => {
        sentCookie = (await route.request().allHeaders()).cookie ?? '';
        await route.fulfill({ contentType: 'text/html', body: '<p>Ready</p>' });
      });
      const page = await context.newPage();
      await page.goto(origin);
      expect(sentCookie).toContain('qa_session=test-session');
      expect(await page.evaluate(() => document.cookie)).not.toContain('test-session');
      expect(await context.cookies()).toEqual([expect.objectContaining({ httpOnly: true, sameSite: 'Lax' })]);
      expect(qaAppCookie('https://app.example.test', 'qa_session', 'test-session').secure).toBe(true);
    } finally {
      await context.close();
    }
  });
  it.each(['activity', 'energy', 'review'] as const)('passes the loaded %s screen', async (screen) => {
    expect(await run(screen)).toEqual([]);
  });
  it.each(['activity', 'energy', 'review'] as const)('fails when %s shows an error state', async (screen) => {
    expect(await run(screen, 'alert')).not.toEqual([]);
  });
  it.each(['activity', 'energy', 'review'] as const)(
    'catches a later %s error after content first appears',
    async (screen) => {
      expect(await run(screen, 'late-alert')).not.toEqual([]);
    },
  );
  it.each(['activity', 'energy', 'review'] as const)('fails when a required %s request fails', async (screen) => {
    expect(await run(screen, 'request')).not.toEqual([]);
  });
  it('fails a review command-feed server error even when the page renders its empty state', async () => {
    expect(await run('review', 'command-error')).not.toEqual([]);
  });
  it('accepts the documented non-owner command-feed denial', async () => {
    expect(await run('review', 'command-forbidden')).toEqual([]);
  });
  it('fails an unexpected command-feed denial', async () => {
    expect(await run('review', 'command-unexpected-denial')).not.toEqual([]);
  });
  it('fails if the non-owner QA account receives command-feed access', async () => {
    expect(await run('review', 'command-allowed')).not.toEqual([]);
  });
  it('fails when a review preview says the game did not load', async () => {
    expect(await run('review', 'preview-error')).not.toEqual([]);
  });
  it('waits for a preview before catching a delayed load failure', async () => {
    expect(await run('review', 'preview-delayed-error')).not.toEqual([]);
  });
  it('passes a preview only after its first frame', async () => {
    expect(await run('review', 'preview-delayed-ready')).toEqual([]);
  });
  it('fails when an alert appears while a preview is loading', async () => {
    expect(await run('review', 'preview-delayed-alert')).not.toEqual([]);
  });
  it('fails a preview that never finishes loading', async () => {
    expect(await run('review', 'preview-stuck')).not.toEqual([]);
  });
  it('fails a preview card with no playable frame', async () => {
    expect(await run('review', 'preview-missing-frame')).not.toEqual([]);
  });
  // Without the press a card's game never starts, and one press must not hide the other card from the check.
  it('presses Play in every preview card and passes once each game shows', async () => {
    expect(await run('review', undefined, cards('ready', 'ready'))).toEqual([]);
  });
  it('fails when the last played card does not load', async () => {
    expect(await run('review', undefined, cards('ready', 'error'))).not.toEqual([]);
  });
  it('fails when the last played card never finishes loading', async () => {
    expect(await run('review', 'card-stuck', cards('ready', 'loading'))).not.toEqual([]);
  });
  it.each([
    ['activity', '.activity-table-ticket'],
    ['energy', '[aria-label="Minerals"]'],
    ['review', '.review-deck'],
  ] as const)('does not pass a blank %s screen, and names the content it waited for', async (screen, wanted) => {
    const [failure, ...others] = await run(screen, 'blank');
    expect(others).toEqual([]);
    expect(failure).toMatch(/: page or required reads did not finish; waited for [^;]+$/u);
    expect(failure).toContain(wanted);
  });
  it.each(['slow-history', 'slow-start-and-history'] as const)(
    'names the request that a screen still waits for (%s)',
    async (slow) => {
      const [failure, ...others] = await run('activity', slow);
      expect(others).toEqual([]);
      expect(failure).toMatch(
        /^\/all\/activity: page or required reads did not finish; waited for its other requests; still open: GET \/api\/v1\/games\/qa-game\/tickets\/completed \(\d+ s\)$/u,
      );
    },
  );
});
