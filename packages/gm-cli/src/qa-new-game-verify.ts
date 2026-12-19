import type { NewGameQaApi } from './qa-new-game-api.js';
import { parentFailure, type NewGameParent } from './qa-new-game-checks.js';
import { QaDecisionInventoryPendingError } from './qa-new-game-decisions.js';
import { QA_TURNS } from './qa-new-game-steps.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Still = (name: string) => Promise<void>;
type InventoryCheck = (repo: string, slug: string) => Promise<void>;

async function verifyLibraryAndEditor(page: Page, gameId: string, still: Still): Promise<void> {
  const timeout = { timeout: 60_000 };
  const cell = page.locator(`[data-game-id="${gameId}"]`);
  const heading = cell.getByRole('heading', { level: 1 });
  await heading.waitFor({ state: 'visible', ...timeout });
  const title = (await heading.getAttribute('aria-label')) ?? (await heading.innerText());
  await page.getByRole('button', { name: 'Menu', exact: true }).click(timeout);
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  await menu.getByRole('button', { name: 'Activity', exact: true }).click(timeout);
  const group = menu.getByRole('group', { name: `${title} builds`, exact: true });
  // The new game and its admitted plan share the scope title. Require the job row, not a decision in the same group.
  const job = group.locator('.studio-menu-job[data-status]').filter({ has: page.getByText(title, { exact: true }) });
  const status = job.locator('.studio-menu-job-state');
  await status.waitFor({ state: 'visible', ...timeout });
  await status.scrollIntoViewIfNeeded(timeout);
  if (!(await status.innerText()).trim()) throw new Error('the New Game plan has no visible status');
  await still('progress');
  await menu.getByRole('button', { name: 'Close menu', exact: true }).click(timeout);

  await cell.getByRole('button', { name: 'Edit', exact: true }).click(timeout);
  await page.waitForURL((url) => url.pathname === `/g/${gameId}` && url.searchParams.get('mode') === 'edit', timeout);
  const stage = page.locator('[data-edit-frame]');
  await stage
    .frameLocator('.game-frame iframe')
    .locator('canvas')
    .first()
    .waitFor({ state: 'visible', ...timeout });
  await stage.locator('.game-loading-layer').waitFor({ state: 'hidden', ...timeout });
  if (await page.locator('.screen-error[role="alert"]').isVisible())
    throw new Error('the editor could not load the game');
  await still('editor');
}

async function waitForDecisionInventory(check: () => Promise<void>, deadline: number): Promise<void> {
  // Only the instance owner can open Requests. The QA maker's game branch records the media-backed decisions.
  let lastPending: string | undefined;
  while (Date.now() < deadline) {
    try {
      await check();
      return;
    } catch (error) {
      if (!(error instanceof QaDecisionInventoryPendingError)) throw error;
      lastPending = error.message;
    }
    const delay = Math.min(30_000, deadline - Date.now());
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(
    `the New Game decision inventory was not ready within 10 minutes${lastPending ? ` (${lastPending})` : ''}`,
  );
}

/** Verify the creator's starter and the filed request without printing its private context. */
export async function verifyNewGame(
  page: Page,
  gameId: string,
  requestId: string,
  repo: string,
  api: Pick<NewGameQaApi, 'report' | 'context'>,
  parents: (repo: string, id: string) => Promise<NewGameParent[]>,
  inventory: InventoryCheck,
  finishedAt: number,
  still: Still,
): Promise<void> {
  if (!/^g_[A-Za-z0-9_-]+$/u.test(gameId) || !/^j_[A-Za-z0-9_-]+$/u.test(requestId))
    throw new Error('invalid QA game or request ID');
  if (!Number.isFinite(finishedAt) || finishedAt > Date.now()) throw new Error('invalid New Game Finish timestamp');
  await verifyLibraryAndEditor(page, gameId, still);

  const queueDeadline = finishedAt + 10 * 60_000;
  const until = Date.now() + 180_000;
  for (;;) {
    const report = await api.report(gameId);
    const job = report.jobs.find((item) => item.id === requestId && item.kind === 'new_game');
    if (job?.repo?.toLowerCase() === repo.toLowerCase() && job.issue !== null) {
      const context = await api.context(requestId);
      if (context.parent?.repo.toLowerCase() !== repo.toLowerCase())
        throw new Error('private context names the wrong repository');
      const failure = parentFailure(await parents(repo, requestId), context, gameId, QA_TURNS);
      if (failure) throw new Error(failure);
      const slug = report.game.slug;
      if (!slug) throw new Error('the new game has no slug for its decision inventory');
      await waitForDecisionInventory(() => inventory(repo, slug), queueDeadline);
      return;
    }
    if (Date.now() >= until) throw new Error('the New Game parent was not filed');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
