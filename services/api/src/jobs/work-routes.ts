import { Hono } from 'hono';

import { withJobDispatchLock } from '@ogm/builder';
import { JOB_STAGE_WORDS, type WorkRef } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { budgetAudience, jobView } from '../budget/audience.js';
import { loadAuthorized } from './authorize.js';
import { active, messageBody } from './controls.js';
import { findJobRow, isWorkBacked, type JobRow } from './repo.js';
import { markTerminal } from './spend-cap.js';

const CANCEL_REASON = 'The creator stopped this request from the app.';

// The job's live tickets: every recorded ticket not yet closed, or the single filed issue of an older job.
function liveTickets(deps: AppDeps, row: JobRow): WorkRef[] {
  const recorded = deps.db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, row.id)).all();
  if (!recorded.length) return [{ repo: row.aiurRepo!, issue: row.aiurIssueNumber! }];
  return recorded.filter((t) => t.terminalState === null).map((t) => ({ repo: t.repo, issue: t.issueNumber }));
}

const filedAndLive = (deps: AppDeps, row: JobRow) =>
  ['filed', 'running', 'paused_budget'].includes(row.state) && isWorkBacked(deps.db, row);

/**
 * Cancel and message a filed job through the work runner (#3428) instead of its aiur daemon. Mounted ahead of the
 * aiur controls; anything else (no runner, a job aiur dispatched, not yet filed or already finished) falls through.
 */
export function createWorkRoutes(): Hono<ApiBindings> {
  return new Hono<ApiBindings>()
    .post('/:id/cancel', async (c, next) => {
      const deps = c.get('deps');
      const runner = deps.registry.workRunner;
      if (!runner) return next();
      const { row } = loadAuthorized(c, 'job.cancel');
      if (!filedAndLive(deps, row)) return next();
      return withJobDispatchLock(row.id, async () => {
        const current = findJobRow(deps.db, row.id);
        if (!filedAndLive(deps, current)) throw new HttpError(409, 'job_not_active');
        let closedFirst = false;
        for (const ref of liveTickets(deps, current)) {
          let applied: boolean;
          try {
            ({ applied } = await runner.cancel(ref, CANCEL_REASON, `cancel-${row.id}`));
          } catch (error) {
            deps.log({ event: 'admin-alert', code: 'cancel_unconfirmed', jobId: row.id, error: (error as Error).name });
            throw new HttpError(503, 'cancel_unconfirmed');
          }
          // A ticket that closed on its own (merged, say) keeps its real outcome; the poller records it.
          if (!applied) {
            closedFirst = true;
            continue;
          }
          deps.db
            .update(schema.jobTickets)
            .set({ terminalState: 'cancelled' })
            .where(
              and(
                eq(schema.jobTickets.jobId, row.id),
                eq(schema.jobTickets.issueNumber, ref.issue),
                isNull(schema.jobTickets.terminalState),
              ),
            )
            .run();
        }
        if (closedFirst) throw new HttpError(409, 'job_not_active');
        const lifecycle = {
          db: deps.db,
          sqlite: deps.sqlite,
          events: deps.events,
          defaults: {
            dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
            defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
            resetZone: deps.config.resetZoneDefault,
          },
        };
        // No aiur usage will settle a deferred release, so the reservation is released now.
        const job = markTerminal(lifecycle, row.id, 'cancelled');
        return c.json(jobView(budgetAudience(c), { ...job, stage: 'cancelled', stageText: JOB_STAGE_WORDS.cancelled }));
      });
    })
    .post('/:id/message', async (c, next) => {
      const deps = c.get('deps');
      const runner = deps.registry.workRunner;
      if (!runner) return next();
      const { row } = loadAuthorized(c, 'job.edit');
      if (!isWorkBacked(deps.db, row)) return next();
      active(row);
      const body = await parseBody(c, messageBody);
      const ref = { repo: row.aiurRepo!, issue: row.aiurIssueNumber! };
      // One message at a time per job, so a double-sent key finds the first one's receipt instead of posting twice.
      await withJobDispatchLock(row.id, () =>
        runner.message(ref, body.text, body.messageId).catch((error: unknown) => {
          deps.log({ event: 'work_message_failed', jobId: row.id, error: (error as Error).name });
          throw new HttpError(503, 'daemon_unavailable');
        }),
      );
      return c.json({ request_id: body.messageId }, 202);
    });
}
