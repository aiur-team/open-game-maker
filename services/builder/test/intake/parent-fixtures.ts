import type { AiurClient } from '@ogm/aiur-client';
import { migrate, openDb, schema, type Db } from '@ogm/db';
import { skillPack } from '@ogm/game-repo-template';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import type { IssuesClient } from '../../src/github/issues.js';
import { createIntake } from '../../src/intake/file-job.js';

// The New Game intake harness the parent and planner-gate tests share.
export const NOW = new Date('2026-11-04T18:00:00.000Z');
export const SESSION_ID = 's_88000000-0000-4000-8000-000000000042';
export const shippedPack = skillPack();

export const CHOICES = {
  genre: 'platformer',
  vibe: 'cozy',
  family: 'chunky-low-poly',
  world: 'floating islands',
  players: 'single',
  pov: 'isometric',
  audio: { style: 'chiptune', mood: 'playful' },
};

export const PLAN = {
  title: 'Lantern Bay',
  summary: 'A cozy island platformer where the player relights harbour lanterns at dusk.',
  scope: { included: ['lanterns'], excluded: ['multiplayer'] },
  tickets: [{ key: 'T1', skills: ['gm-core'], dependsOn: [], acceptanceCriteria: ['the lighthouse lights up'] }],
};

export function seed(db: Db, kind: 'new_game' | 'feature' = 'new_game') {
  db.insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Lantern Bay',
      slug: 'lantern-bay',
      visibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'game',
      repoVisibility: 'private',
      repoUrl: 'https://github.com/owner/game',
      createdAt: NOW.toISOString(),
    })
    .run();
  db.insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind,
      complexity: kind === 'new_game' ? 3 : 2,
      state: 'admitted',
      start: 'now',
      slot: kind === 'new_game' ? 'new_game' : 'edit',
      plan: JSON.stringify(PLAN),
      reservation: JSON.stringify({ amountMicroUsd: 9_000_001, sizeClass: 'large', confidence: 'low' }),
      hardCapMicroUsd: 12_000_000,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  // The scope chat's own job; the New Game request job above is what the parent issue belongs to.
  db.insert(schema.jobs)
    .values({
      id: 'j_scope',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'scope',
      complexity: 1,
      state: 'filed',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify(PLAN),
      reservation: JSON.stringify({ amountMicroUsd: 1_000_000, sizeClass: 'small', confidence: 'low' }),
      hardCapMicroUsd: 1_000_000,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  db.insert(schema.scopeSessions)
    .values({
      id: SESSION_ID,
      gameId: 'g_1',
      creatorId: 'u_1',
      jobId: 'j_scope',
      status: 'agreed',
      revision: 1,
      choices: JSON.stringify(CHOICES),
      scope: JSON.stringify({
        session_id: SESSION_ID,
        revision: 1,
        title: PLAN.title,
        summary: PLAN.summary,
        scope: PLAN.scope,
        tickets: PLAN.tickets.map((ticket) => ({ ...ticket, title: ticket.key })),
        complexity: 3,
        open_questions: [],
        ideas: [],
      }),
      scopeHash: 'a'.repeat(64),
      createdAt: new Date(NOW.getTime() - 60_000).toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
}

export function harness(kind: 'new_game' | 'feature' = 'new_game', plannerShipped = true) {
  const { sqlite, db } = openDb(':memory:');
  migrate({ sqlite });
  seed(db, kind);
  const calls: string[] = [];
  let issueNumber = 0;
  const created: { title: string; body: string; labels: string[] }[] = [];
  const issues: IssuesClient = {
    hasDesignLoopSkill: vi.fn().mockResolvedValue(true),
    ensureLabel: vi.fn(async (_repo, name) => {
      calls.push(`ensure:${name}`);
    }),
    findByMarkers: vi.fn(async () => null),
    create: vi.fn(async (_repo, issue) => {
      issueNumber += 1;
      calls.push(`create:${issueNumber}`);
      created.push(issue);
      return { number: issueNumber, url: `https://github.com/owner/game/issues/${issueNumber}` };
    }),
    labels: vi.fn(async () => []),
    addLabel: vi.fn(async (_repo, number, label) => {
      calls.push(`label:${number}:${label}`);
    }),
    addLabels: vi.fn(async () => undefined),
    removeLabel: vi.fn(async () => undefined),
    blockBy: vi.fn(async (_repo, number, parent) => {
      calls.push(`block:${number}:${parent}`);
    }),
    unblockBy: vi.fn(async (_repo, number, parent) => {
      calls.push(`unblock:${number}:${parent}`);
    }),
    close: vi.fn(async () => undefined),
    setStateLabel: vi.fn(async () => undefined),
  };
  const aiur: Pick<AiurClient, 'setSpendCap' | 'refresh'> = {
    setSpendCap: vi.fn(async (id, usd) => {
      calls.push(`cap:${id}:${usd}`);
      return { amount: usd, currency: 'USD' };
    }),
    refresh: vi.fn(async () => void calls.push('refresh')),
  };
  const alerts: unknown[] = [];
  const failJob = vi.fn((jobId: string) => {
    db.update(schema.jobs)
      .set({ state: 'failed', terminalAt: NOW.toISOString(), updatedAt: NOW.toISOString() })
      .where(eq(schema.jobs.id, jobId))
      .run();
  });
  const fleet = {
    ensureDaemon: vi.fn(async () => ({
      status: 'running' as const,
      daemon: {
        slug: 'lantern-bay',
        repo: 'owner/game',
        checkoutPath: '/srv/ogm/owner-game',
        unit: 'ogm-aiur@owner-game.service',
        envFile: '/srv/ogm/owner-game.env',
        port: 4101,
        clientToken: 'token',
        status: 'running' as const,
      },
    })),
  };
  const intake = createIntake({
    db,
    backend: 'aiur',
    fleet,
    issues,
    aiurForGame: async () => aiur,
    skillPack: {
      ...shippedPack,
      discovery: shippedPack.discovery.filter(({ name }) => plannerShipped || name !== 'gm-new-game'),
    },
    coreRepo: 'example/core',
    failJob,
    now: () => NOW,
    sleep: async () => undefined,
    alert: (event) => alerts.push(event),
  });
  return { sqlite, db, calls, issues, aiur, fleet, intake, alerts, failJob, created };
}

export function close(input: ReturnType<typeof harness>) {
  input.intake.stop();
  input.sqlite.close();
}
