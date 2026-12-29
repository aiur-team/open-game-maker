import { JobPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { readLabelAliases, readRoles } from '@ogm/game-repo-template';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { plannerCheckpointBranch, type PlannerBase } from './planner-base.js';
import { HttpError } from '../app/errors.js';
import { admit } from '../jobs/admission.js';
import { accountRoleForUser } from '../accounts/actor.js';

const Child = z
  .object({
    key: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    role: z.string(),
    decisions: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,100}$/)).max(100),
    complexity: z.number().int().min(1).max(5),
    firstPlayable: z.boolean().default(false),
    plan: JobPlan,
  })
  .strict();

/** Verify the pushed inventory before admitting a child; QA needs no retained ref because it never builds. */
export async function admitVerifiedPlannerChild(
  deps: AppDeps,
  parentId: string,
  raw: unknown,
  checkpoint: { repo: string; workspace: string; slug: string; base: PlannerBase; testGame: boolean },
) {
  const { repo, workspace, slug, base, testGame } = checkpoint;
  const decisions = typeof raw === 'object' && raw !== null && 'decisions' in raw ? raw.decisions : undefined;
  if (
    !deps.registry.plannerBaseVerifier ||
    !(await deps.registry.plannerBaseVerifier(repo, workspace, slug, base, decisions, !testGame))
  )
    throw new HttpError(409, 'invalid_planner_base');
  return admitPlannerChild(deps, parentId, raw, {
    ...base,
    branch: testGame ? base.branch : plannerCheckpointBranch(base.sha),
  });
}

/** Submit one child through normal job admission and budget accounting, with an atomic per-game limit. */
export async function admitPlannerChild(deps: AppDeps, parentId: string, raw: unknown, base: PlannerBase) {
  const parsed = Child.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, 'invalid_planner_child');
  const input = parsed.data;
  if (
    ![...readRoles().map((role) => role.label), ...Object.keys(readLabelAliases())].includes(input.role) ||
    input.plan.tickets.length !== 1 ||
    input.plan.tickets[0]!.dependsOn.length !== 0
  )
    throw new HttpError(400, 'invalid_planner_child');
  const parent = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId)).get();
  if (!parent) throw new HttpError(404, 'new_game_request_not_found');
  const account = accountRoleForUser(deps.db, parent.creatorId);
  if (!account) throw new HttpError(403, 'invalid_planner_child');
  const storedPlan = JSON.parse(parent.plan) as { _plannerTicketLimit?: unknown };
  const storedLimit = storedPlan._plannerTicketLimit;
  const limit =
    typeof storedLimit === 'number' && Number.isSafeInteger(storedLimit) && storedLimit > 0
      ? storedLimit
      : (deps.config.plannerTicketLimit ?? 1);
  const ticket = input.plan.tickets[0]!;
  const plan = {
    ...input.plan,
    _plannerBase: base,
    _firstPlayable: input.firstPlayable,
    tickets: [
      {
        ...ticket,
        skills: [
          ...ticket.skills.filter((skill) => !skill.startsWith('role:') && !skill.startsWith('decision:')),
          input.role,
          ...input.decisions.map((id) => `decision:${id}`),
        ],
      },
    ],
  };
  return admit(
    {
      db: deps.db,
      sqlite: deps.sqlite,
      events: deps.events,
      defaults: {
        dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
        defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
        resetZone: deps.config.resetZoneDefault,
      },
      plannerChild: { parentJobId: parentId, limit },
    },
    {
      gameId: parent.gameId,
      branchId: 'main',
      kind: 'feature',
      complexity: input.complexity,
      plan,
      start: 'now',
      idempotencyKey: `planner:${parentId}:${input.key}`,
    },
    { userId: parent.creatorId, platformRole: 'none', capability: account === 'player' ? 'player' : 'creator' },
  );
}

export function plannerChildStatus(deps: AppDeps, parentId: string, key: string) {
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(key)) throw new HttpError(400, 'invalid_planner_child');
  const parent = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId)).get();
  const child = deps.db
    .select()
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.idempotencyKey, `planner:${parentId}:${key}`),
        eq(schema.jobs.creatorId, parent?.creatorId ?? ''),
        eq(schema.jobs.gameId, parent?.gameId ?? ''),
      ),
    )
    .get();
  if (!child) throw new HttpError(404, 'planner_child_not_found');
  const ticket = deps.db
    .select({ todoAt: schema.jobTickets.todoAt, filedAt: schema.jobTickets.filedAt })
    .from(schema.jobTickets)
    .where(eq(schema.jobTickets.jobId, child.id))
    .get();
  return {
    jobId: child.id,
    state: child.state,
    issueNumber: child.aiurIssueNumber,
    todoAt: ticket?.todoAt ?? null,
    filedAt: ticket?.filedAt ?? null,
  };
}
