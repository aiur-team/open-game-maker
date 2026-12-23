import { expect, test, type Route } from '@playwright/test';
import type { GameCommand } from '@ogm/contracts';
import { installAuthRoutes } from './fixtures/auth-routes';

const gameId = 'g_dusk';
const game = {
  id: gameId,
  ownerId: 'u1',
  title: 'Dusk Helm',
  slug: 'dusk-helm',
  repo: null,
  createdAt: '2026-12-01T00:00:00Z',
};

function command(number: number, title: string, question: string): GameCommand {
  return {
    job_id: null,
    ticket: '57',
    title,
    command_id: `review-${number}`,
    decision_id: `review-${number}`,
    version: 1,
    question,
    options: [
      { id: 'torch', label: 'warmer torch', media: { url: '/review-example/torch.svg', width: 16, height: 9 } },
      { id: 'dusk', label: 'cooler dusk', media: { url: '/review-example/dusk.svg', width: 16, height: 9 } },
    ],
    blocking: false,
    opened_at: '2026-12-11T00:00:00Z',
    review_number: number,
  };
}

test.use({ serviceWorkers: 'block' });

test('keeps a picture-review draft across reload and another request, then sends the selected picture', async ({
  page,
}) => {
  await installAuthRoutes(page, { signedIn: true });
  const first = command(1, 'Dusk and torch', 'Warmer torch or cooler dusk?');
  const second = command(2, 'The far path', 'Which path should lead into the woods?');
  const answers: unknown[] = [];
  let answered = false;
  const drafts = new Map<string, unknown>();
  await page.route('**/review-example/*.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><path fill="gray" d="M0 0h16v9H0z"/></svg>',
    }),
  );
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/games/resolve/dusk-helm') return json(route, { game });
    if (path === `/api/v1/games/${gameId}/commands`)
      return json(route, { commands: answered ? [second] : [first, second] });
    if (path === `/api/v1/games/${gameId}/commands/review-1/answer`) {
      answers.push(route.request().postDataJSON());
      if (answers.length === 1) return json(route, { error: 'unavailable' }, 503);
      answered = true;
      return json(route, { status: 'answered' });
    }
    if (path === `/api/v1/games/${gameId}/tickets/57/conversation`) {
      return json(route, { messages: [{ text: 'The dusk pass is ready.' }], workerUnavailable: false });
    }
    if (path === `/api/v1/games/${gameId}/review-drafts`) {
      return json(route, { drafts: Array.from(drafts, ([key, deck]) => ({ key, deck })) });
    }
    if (path.startsWith(`/api/v1/games/${gameId}/review-drafts/`)) {
      drafts.set(decodeURIComponent(path.split('/').at(-1)!), route.request().postDataJSON().deck);
      return route.fulfill({ status: 204 });
    }
    if (path === `/api/v1/games/${gameId}/review-rounds`) return json(route, { rounds: [] });
    if (path === `/api/v1/games/${gameId}/reviews`) return json(route, { reviews: [] });
    if (path === `/api/v1/games/${gameId}/editor/scenes`) return json(route, { scenes: [] });
    if (path === `/api/v1/games/${gameId}/previews`) return json(route, { previews: [] });
    if (path === '/api/v1/games') return json(route, { games: [game] });
    if (path === '/api/v1/jobs' || path === '/api/v1/jobs/active') return json(route, { jobs: [] });
    if (path === '/api/v1/notifications/stream') {
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    }
    if (path === '/api/v1/me') return route.fallback();
    return json(route, { error: 'not_mocked' }, 404);
  });
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort();
  });
  await page.goto('/dusk-helm/review/1');
  const card = page.getByRole('article', { name: first.question });
  const cooler = card.getByRole('button', { name: 'B, thumbs up' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Send review' })).toHaveCount(0);
  await cooler.focus();
  await expect(cooler).toBeFocused();
  await cooler.press('Enter');
  await expect(cooler).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('textbox', { name: 'Review note' }).fill('Keep the torch readable.');
  await card.getByRole('button', { name: 'Ask for another round' }).click();
  await expect
    .poll(() => drafts.get('review-1:1'))
    .toEqual({
      note: 'Keep the torch readable.',
      reReview: true,
      cards: [{ option_id: 'dusk', verdict: 'like' }],
    });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(cooler).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('textbox', { name: 'Review note' })).toHaveValue('Keep the torch readable.');
  await expect(card.getByRole('button', { name: 'Ask for another round' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('link', { name: 'The far path, open' }).click();
  const other = page.getByRole('article', { name: second.question });
  await expect(other).toBeVisible();
  await expect(other.getByRole('textbox', { name: 'Review note' })).toHaveValue('');
  expect(answers).toHaveLength(0);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('link', { name: 'Dusk and torch, draft' }).click();
  await expect(cooler).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('textbox', { name: 'Review note' })).toHaveValue('Keep the torch readable.');
  await expect(card.getByRole('button', { name: 'Ask for another round' })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect(card.getByRole('alert')).toHaveText('That answer did not send. Try again.');
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByRole('heading', { name: 'Saved' })).toBeVisible();
  expect(answers).toEqual(
    Array.from({ length: 2 }, () => ({
      option_id: 'dusk',
      version: 1,
      review: { likes: ['dusk'], dislikes: [], notes: 'Keep the torch readable.', reReview: true },
    })),
  );
});

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    headers: { 'x-ogm-user-id': 'u1' },
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}
