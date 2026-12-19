import { schema, type Db } from '@ogm/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

const Opening = z.object({ summary: z.string(), scope: z.object({ included: z.array(z.string()) }) });

// A job's unambiguous opening preserves the creator's words; a title or an agent interpretation does not.
export function originalRequest(db: Db, gameId: string, project: string, ticket: string): string | null {
  if (!/^[1-9][0-9]*$/u.test(ticket) || !Number.isSafeInteger(Number(ticket))) return null;
  const jobs = db
    .select({ plan: schema.jobs.plan })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.gameId, gameId),
        eq(schema.jobs.aiurIssueNumber, Number(ticket)),
        sql`lower(${schema.jobs.aiurRepo}) = ${project.toLowerCase()}`,
      ),
    )
    .limit(2)
    .all();
  if (jobs.length !== 1) return null;
  try {
    const parsed = Opening.safeParse(JSON.parse(jobs[0]!.plan));
    if (!parsed.success) return null;
    const included = parsed.data.scope.included;
    return included.length === 1 && included[0]?.slice(0, 4000) === parsed.data.summary ? included[0] : null;
  } catch {
    return null;
  }
}
