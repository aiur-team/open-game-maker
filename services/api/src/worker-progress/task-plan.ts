import { JobPlan } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

/** What a ticket's job plan says the task is. The plan's summary stays out: a planner writes it for the worker. */
export type TaskPlan = { included: string[]; excluded: string[]; acceptance: string[] };

/**
 * A ticket's scope and acceptance lines from the job that filed it (#3661), empty for a ticket no job filed. The scope
 * is the whole request's; the acceptance lines are the ones of the plan ticket this issue was filed for.
 */
export function taskPlan(db: Db, jobId: string | undefined, issue: number): TaskPlan {
  const row =
    jobId === undefined
      ? undefined
      : db
          .select({ plan: schema.jobs.plan, key: schema.jobTickets.key })
          .from(schema.jobs)
          .leftJoin(
            schema.jobTickets,
            and(eq(schema.jobTickets.jobId, schema.jobs.id), eq(schema.jobTickets.issueNumber, issue)),
          )
          .where(eq(schema.jobs.id, jobId))
          .get();
  const plan = row && JobPlan.safeParse(JSON.parse(row.plan)).data;
  return {
    included: plan?.scope.included ?? [],
    excluded: plan?.scope.excluded ?? [],
    acceptance: plan?.tickets.find(({ key }) => key === row?.key)?.acceptanceCriteria ?? [],
  };
}
