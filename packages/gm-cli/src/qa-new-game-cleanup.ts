import type { QaGameReport } from './qa-new-game-api.js';
import { cleanupFailure, cleanupTargetFailure, qaPlannerParent } from './qa-new-game-checks.js';
import type { QaPlanTicket } from './qa-new-game-issues.js';

export type QaCleanupServices = {
  report(id: string): Promise<QaGameReport>;
  cancel(jobId: string): Promise<void>;
  unitStopped(slug: string): Promise<boolean>;
  checkOwnership(folder: string, gameId: string): Promise<void>;
  checkTickets(jobId: string, tickets: { key: string; issue: number; sig?: string }[]): Promise<void>;
  closeParent(jobId: string, gameId: string, issue: number): Promise<void>;
  closeScopeIssue(jobId: string, issue: number): Promise<void>;
  closePlanIssue(slug: string, parent: number, ticket: QaPlanTicket, planner: boolean): Promise<void>;
  closeCreationPull(folder: string): Promise<void>;
  closeScopePulls(folder: string, issues: { issue: number; sessionId: string }[], planners: number[]): Promise<void>;
  closePlannerBranches(
    folder: string,
    planners: number[],
    bases: NonNullable<QaGameReport['jobs'][number]['plannerBase']>[],
  ): Promise<void>;
  noOpenIssues(slug: string): Promise<void>;
  removeFolder(folder: string): Promise<void>;
  deleteGame(
    id: string,
    folder: string,
    jobs: string[],
    tickets: QaGameReport['tickets'],
    sessions: QaGameReport['sessions'],
  ): Promise<void>;
  readyToDelete(): Promise<void>;
  gameExists(id: string): Promise<boolean>;
  sleep(ms: number): Promise<void>;
};

/** Stop the exact QA game's work and remove external artifacts before permitting its database row to be deleted. */
export async function cleanupQaGame(id: string, repo: string, services: QaCleanupServices, waitMs = 40 * 60_000) {
  if (!/^g_[A-Za-z0-9_-]+$/u.test(id)) throw new Error('invalid QA game ID');
  let report = await services.report(id);
  function checkTarget(value: QaGameReport) {
    if (value.game.id !== id) throw new Error('QA report names a different game');
    const failure = cleanupTargetFailure(value, repo);
    if (failure) throw new Error(failure);
  }
  checkTarget(report);
  const folder = report.game.path!;
  function checkFolder(value: QaGameReport) {
    checkTarget(value);
    if (value.game.path !== folder) throw new Error('QA game folder changed during cleanup');
  }
  await services.checkOwnership(folder, id);
  for (const job of report.jobs) {
    if (!['cancelled', 'done', 'failed'].includes(job.state)) {
      await services.checkTickets(
        job.id,
        report.tickets.filter((ticket) => ticket.jobId === job.id),
      );
      await services.cancel(job.id);
    }
  }
  // Fleet stops an idle daemon after 30 minutes; verify both its registry state and the host unit before deletion.
  const until = Date.now() + waitMs;
  for (;;) {
    report = await services.report(id);
    checkFolder(report);
    const failure = cleanupFailure(report, repo);
    if (!failure && (await services.unitStopped(report.game.slug!))) break;
    if (Date.now() >= until) throw new Error(failure ?? 'QA daemon unit did not stop');
    await services.sleep(5_000);
  }

  for (const job of report.jobs)
    await services.checkTickets(
      job.id,
      report.tickets.filter((ticket) => ticket.jobId === job.id),
    );

  async function recheckStoppedTarget() {
    const latest = await services.report(id);
    checkFolder(latest);
    const failure = cleanupFailure(latest, repo);
    if (failure) throw new Error(failure);
  }
  await recheckStoppedTarget();
  const planners: number[] = [];
  for (const ticket of report.tickets) {
    const job = report.jobs.find((candidate) => candidate.id === ticket.jobId)!;
    if (job.kind === 'scope') await services.closeScopeIssue(ticket.jobId, ticket.issue);
    else if (job.kind === 'new_game' && ticket.key === 'new-game')
      await services.closeParent(ticket.jobId, id, ticket.issue);
    else {
      const planner = job.kind === 'new_game';
      const parentJob = planner ? job : qaPlannerParent(job, report.jobs)!;
      const parent = report.tickets.find((item) => item.jobId === parentJob.id && item.key === 'new-game');
      if (!parent) throw new Error('QA plan does not have a recorded parent');
      await services.closePlanIssue(report.game.slug!, parent.issue, ticket, planner);
      if (planner) planners.push(ticket.issue);
    }
  }
  const slug = report.game.slug!;
  await services.noOpenIssues(slug);
  await services.closeCreationPull(folder);
  await services.closeScopePulls(
    folder,
    report.tickets
      .filter((ticket) => report.jobs.some((job) => job.id === ticket.jobId && job.kind === 'scope'))
      .map((ticket) => ({
        issue: ticket.issue,
        sessionId: report.sessions.find((session) => session.jobId === ticket.jobId)!.id,
      })),
    planners,
  );
  await services.closePlannerBranches(
    folder,
    planners,
    report.jobs.flatMap((job) => (job.plannerBase ? [job.plannerBase] : [])),
  );
  await recheckStoppedTarget();
  await services.removeFolder(folder);
  await services.noOpenIssues(slug);
  for (const job of report.jobs)
    await services.checkTickets(
      job.id,
      report.tickets.filter((ticket) => ticket.jobId === job.id),
    );
  await services.readyToDelete();
  await services.deleteGame(
    id,
    folder,
    report.jobs.map((job) => job.id),
    report.tickets,
    report.sessions,
  );
  if (await services.gameExists(id)) throw new Error('QA game deletion was not verified');
}
