import type { NewGameQaApi } from './qa-new-game-api.js';
import { parentFailure, type NewGameParent } from './qa-new-game-checks.js';
import type { GitHubRequest } from './qa-new-game-folder-github.js';
import { parkedPlan, verifyParkedPlanner } from './qa-new-game-parked.js';
import { QA_TURNS } from './qa-new-game-steps.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Still = (name: string) => Promise<void>;
export type ParkedPlanEvidence = NonNullable<Awaited<ReturnType<typeof parkedPlan>>> & { plannerIssue: number };

/** Verify Finish through the actual filed plan, stopping before any implementation can start. */
export async function verifyNewGame(
  page: Page,
  gameId: string,
  requestId: string,
  repo: string,
  api: Pick<NewGameQaApi, 'report' | 'context'>,
  parents: (repo: string, id: string) => Promise<NewGameParent[]>,
  request: GitHubRequest,
  finishedAt: number,
  still: Still,
  turns: readonly string[] = QA_TURNS,
): Promise<ParkedPlanEvidence> {
  if (!/^g_[A-Za-z0-9_-]+$/u.test(gameId) || !/^j_[A-Za-z0-9_-]+$/u.test(requestId))
    throw new Error('invalid QA game or request ID');
  if (!Number.isFinite(finishedAt) || finishedAt > Date.now()) throw new Error('invalid New Game Finish timestamp');
  await page.locator(`[data-game-id="${gameId}"]`).getByRole('heading', { level: 1 }).waitFor({ timeout: 60_000 });

  const deadline = finishedAt + 10 * 60_000;
  while (Date.now() < deadline) {
    const report = await api.report(gameId);
    if (report.game.id !== gameId) throw new Error('New Game report names a different game');
    const job = report.jobs.find((item) => item.id === requestId && item.kind === 'new_game');
    if (job?.state === 'failed' || job?.state === 'cancelled') throw new Error('New Game planning did not finish');
    if (job?.repo?.toLowerCase() === repo.toLowerCase() && job.issue !== null) {
      const context = await api.context(requestId);
      if (context.request !== requestId || context.parent?.repo.toLowerCase() !== repo.toLowerCase())
        throw new Error('private context names the wrong repository');
      const issues = await parents(repo, requestId);
      const failure = parentFailure(issues, context, gameId, turns);
      if (failure) throw new Error(failure);
      const parent = issues[0]!;
      const plan = await parkedPlan(repo, requestId, parent.number, report, request);
      // A partial plan can have valid parked tickets while its planner is still filing more.
      if (job.state === 'done') {
        if (!plan) throw new Error('completed New Game plan has no fully filed parked tickets');
        const order = /^## Build Order\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/imu.exec(parent.body)?.[1] ?? '';
        const refs = new Set([...order.matchAll(/#(\d+)/gu)].map((match) => Number(match[1])));
        if (refs.size !== plan.tickets.length || plan.tickets.some(({ issue }) => !refs.has(issue)))
          throw new Error('completed New Game Build Order does not match its parked tickets');
        const plannerIssue = await verifyParkedPlanner(repo, requestId, report, request);
        await still('parked-plan-library');
        return { ...plan, plannerIssue };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, Math.max(0, deadline - Date.now()))));
  }
  throw new Error('the New Game plan was not filed as parked tickets within 10 minutes');
}
