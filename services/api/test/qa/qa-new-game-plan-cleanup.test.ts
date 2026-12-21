import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { createGameRow } from '../../src/games/games.js';
import { ensureQaAccount } from '../../src/qa/account.js';
import { deleteQaNewGame, newGameQaReport } from '../../src/qa/unprovisioned-games.js';
import { makeDeps } from '../helpers.js';

it('deletes only terminal never-dispatched planner children belonging to the same QA request', () => {
  const deps = makeDeps();
  const qa = ensureQaAccount(deps.db, {
    email: 'qa-health-maker@app.example.test',
    appOrigin: deps.config.appOrigin,
    maintainers: new Set(),
    log: deps.log,
  });
  const game = createGameRow(deps.db, { ownerId: qa.userId, title: 'QA plan', repoVisibility: 'private' });
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'instance', githubRepo: 'games', repoUrl: 'https://github.com/instance/games' })
    .where(eq(schema.games.id, game.id))
    .run();
  const base = {
    gameId: game.id,
    branchId: 'main',
    creatorId: qa.userId,
    complexity: 2,
    start: 'now' as const,
    plan: '{}',
    reservation: '{}',
    hardCapMicroUsd: 1,
    createdAt: 'now',
    updatedAt: 'now',
    releasedAt: 'now',
    aiurRepo: 'instance/games',
  };
  deps.db
    .insert(schema.jobs)
    .values([
      { ...base, id: 'j_parent', kind: 'new_game', state: 'done', slot: 'new_game', aiurIssueNumber: 12 },
      {
        ...base,
        id: 'j_child',
        kind: 'feature',
        state: 'cancelled',
        slot: 'edit',
        plan: JSON.stringify({
          _plannerBase: { branch: 'aiur/12', sha: 'a'.repeat(40) },
          tickets: [{ skills: ['role:gameplay'] }],
        }),
        idempotencyKey: 'planner:j_parent:prototype',
        aiurIssueNumber: 13,
      },
    ])
    .run();
  const tickets = [
    { jobId: 'j_parent', key: 'new-game', repo: 'instance/games', issue: 11 },
    { jobId: 'j_parent', key: 'new-game-plan', repo: 'instance/games', issue: 12 },
    { jobId: 'j_child', key: 'build', repo: 'instance/games', issue: 13 },
  ];
  deps.db
    .insert(schema.jobTickets)
    .values(
      tickets.map(({ issue, ...ticket }) => ({ ...ticket, issueNumber: issue, sig: 'a'.repeat(64), filedAt: 'now' })),
    )
    .run();
  const expected = {
    folder: game.githubPath!,
    repo: 'instance/games',
    jobs: ['j_parent', 'j_child'],
    tickets,
    sessions: [],
  };
  const remove = () => deleteQaNewGame(deps.db, game.id, expected, deps.config);
  const updateChild = (value: Partial<typeof schema.jobs.$inferInsert>) =>
    deps.db.update(schema.jobs).set(value).where(eq(schema.jobs.id, 'j_child')).run();
  updateChild({ idempotencyKey: 'planner:j_other:prototype' });
  expect(remove).toThrow();
  updateChild({ idempotencyKey: 'planner:j_parent:prototype', aiurRunId: 'work' });
  expect(remove).toThrow();
  updateChild({ aiurRunId: null });
  const markTodo = (todoAt: string | null) =>
    deps.db.update(schema.jobTickets).set({ todoAt }).where(eq(schema.jobTickets.jobId, 'j_child')).run();
  markTodo('now');
  expect(remove).toThrow();
  markTodo(null);
  expect(newGameQaReport(deps.db, game.id, deps.config)).toMatchObject({
    jobs: expect.arrayContaining([
      expect.objectContaining({
        id: 'j_child',
        idempotencyKey: 'planner:j_parent:prototype',
        aiurRunId: null,
        plannerBase: { branch: 'aiur/12', sha: 'a'.repeat(40) },
        plannerRole: 'role:gameplay',
      }),
    ]),
    tickets: expect.arrayContaining([expect.objectContaining({ jobId: 'j_child', todoAt: null, filedAt: 'now' })]),
  });
  remove();
  expect(deps.db.select().from(schema.games).where(eq(schema.games.id, game.id)).get()).toBeUndefined();
});
