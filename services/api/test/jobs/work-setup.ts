import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import { markRunning } from '../../src/jobs/spend-cap.js';
import { markJobTerminal } from '../../src/jobs/terminal.js';
import { pollWork } from '../../src/jobs/work-poller.js';
import { installUsers, makeDeps, seedAccounts } from '../helpers.js';

export const at = '2026-12-18T10:00:00.000Z';
export const receiptFor = (ref: WorkRef, key: string) => ({ ref, key, generation: 1, applied: true, at });
const ticket = { key: 't0', skills: [], dependsOn: [], acceptanceCriteria: ['jumps higher'] };

// The runner the poller and controls read: facts per issue, and the close the GitHub runner records on read.
function fakeRunner(deps: ReturnType<typeof makeDeps>) {
  const facts = new Map<number, WorkFacts>();
  const set = (issue: number, value: Partial<WorkFacts>) => {
    facts.set(issue, { state: 'open', held: false, blocked: false, reasons: [], updatedAt: at, ...value });
    // As the GitHub runner's read does: a close is recorded once, with its PR.
    if (value.state === 'closed')
      deps.db
        .insert(schema.workEvents)
        .values({ repo: 'owner/games', issue, kind: 'ticket.closed', at, detail: JSON.stringify(value.pr ?? {}) })
        .run();
  };
  const runner = {
    read: vi.fn(async (ref: WorkRef) => facts.get(ref.issue)!),
    cancel: vi.fn(async (ref: WorkRef, _reason: string, key: string) => {
      set(ref.issue, { state: 'closed', outcome: 'cancelled' });
      return receiptFor(ref, key);
    }),
    message: vi.fn(async (ref: WorkRef, _text: string, key: string) => receiptFor(ref, key)),
    start: vi.fn(),
    file: vi.fn(),
  } satisfies WorkRunner;
  return { runner, set };
}

export function setup(
  state: 'admitted' | 'filed' | 'running',
  tickets: number[] = [142],
  backend: 'work' | 'aiur' = 'work',
) {
  const deps = makeDeps();
  deps.config.instanceOwnerId = 'u_1';
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'QA game',
      slug: 'qa-game',
      visibility: 'private',
      repoVisibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'games',
      createdAt: at,
    })
    .run();
  deps.db
    .insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'feature',
      complexity: 1,
      state,
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Jump',
        summary: 'Higher',
        scope: { included: [], excluded: [] },
        tickets: [ticket],
      }),
      reservation: '{"amountMicroUsd":1000000,"sizeClass":"small","confidence":"low"}',
      hardCapMicroUsd: 1_000_000,
      backend: backend === 'work' ? 'github' : 'aiur',
      aiurRepo: 'owner/games',
      aiurIssueNumber: tickets[0]!,
      createdAt: at,
      updatedAt: at,
    })
    .run();
  deps.db
    .insert(schema.jobTickets)
    .values(
      tickets.map((issue, i) => ({ jobId: 'j_1', key: `t${i}`, issueNumber: issue, repo: 'owner/games', sig: 's' })),
    )
    .run();
  // The runner queued these tickets; an aiur-dispatched job has no such row.
  if (backend === 'work')
    deps.db
      .insert(schema.workEvents)
      .values(tickets.map((issue) => ({ repo: 'owner/games', issue, kind: 'ticket.queued', at, detail: '{}' })))
      .run();
  const user = {
    kind: 'user',
    userId: 'u_1',
    platformRole: 'none',
    capability: 'creator',
    email: 'o@example.test',
  } as const;
  installUsers(deps, [user]);
  seedAccounts(deps, [user]);

  const { runner, set } = fakeRunner(deps);
  for (const issue of tickets) set(issue, {});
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
  const poll = (aiurOn = true) =>
    pollWork({
      db: deps.db,
      runner,
      aiurOn,
      markRunning: (jobId) => void markRunning(lifecycle, jobId),
      markTerminal: (jobId, terminal) => markJobTerminal(lifecycle, jobId, terminal),
      log: () => undefined,
    });
  const job = () => deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  return { deps, lifecycle, runner, set, poll, job };
}
