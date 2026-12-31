import type { AiurClient } from '@ogm/aiur-client';
import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';

import type { ChatJob } from '../../src/app/registry.js';
import { DRAFT_TTL_MS } from '../../src/new-game/drafts.js';
import { makeApp, makeDeps } from '../helpers.js';

export const FIXTURES = new URL('./fixtures/', import.meta.url);
export const JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
export const OTHER_JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e70';

export const users = {
  owner: {
    kind: 'user',
    userId: 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e03',
    platformRole: 'none',
    capability: 'creator',
  },
  sibling: {
    kind: 'user',
    userId: 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e04',
    platformRole: 'none',
    capability: 'creator',
  },
  player: {
    kind: 'user',
    userId: 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e05',
    platformRole: 'none',
    capability: 'player',
  },
  maintainer: {
    kind: 'user',
    userId: 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e06',
    platformRole: 'maintainer',
    capability: 'creator',
  },
  // An administrator who owns none of the fixture's games.
  admin: {
    kind: 'user',
    userId: 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e07',
    platformRole: 'admin',
    capability: 'creator',
  },
} as const satisfies Record<string, Principal>;

export function chatJob(overrides: Partial<ChatJob> = {}): ChatJob {
  return {
    jobId: JOB_ID,
    gameId: 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01',
    ownerId: users.owner.userId,
    kind: 'feature',
    state: 'running',
    aiur: { daemonSlug: 'game-1', ticket: '142' },
    ...overrides,
  };
}

// A mutable job table standing in for OGM-013's.
export function jobTable(...jobs: ChatJob[]) {
  const byId = new Map(jobs.map((job) => [job.jobId, job]));
  return {
    byId,
    directory: {
      get: async (jobId: string) => byId.get(jobId) ?? null,
      active: async () => [...byId.values()].filter((job) => job.aiur !== null),
    },
  };
}

export type FakeAiur = Pick<AiurClient, 'message' | 'progress' | 'decisions' | 'decision' | 'decide'>;

function seedScopeDraft(deps: ReturnType<typeof makeDeps>, job: ChatJob): void {
  if (job.kind !== 'scope' || !job.jobId.startsWith('draft:')) return;
  const draftId = job.jobId.slice('draft:'.length);
  const now = new Date();
  const { owner, name } = deps.config.instanceRepo;
  // The production directory resolves a draft job only while its backing draft exists.
  deps.db
    .insert(schema.gameDrafts)
    .values({
      id: draftId,
      creatorId: job.ownerId,
      choices: JSON.stringify({
        genre: 'Adventure',
        vibe: 'Cozy',
        family: 'pixel',
        world: 'Forest',
        players: 'single',
        pov: 'iso',
      }),
      ticketRepo: job.aiur ? `${owner}/${name}` : null,
      ticketNumber: job.aiur ? Number(job.aiur.ticket) : null,
      status: 'open',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + DRAFT_TTL_MS).toISOString(),
    })
    .run();
  deps.db
    .insert(schema.draftBudget)
    .values({
      draftId,
      userId: job.ownerId,
      capMicroUsd: 1_000_000,
      startedAt: now.toISOString(),
      legacyAccounting: job.aiur !== null,
    })
    .run();
}

export function makeChatDeps(jobs = jobTable(chatJob()), client?: FakeAiur, seedGame = true) {
  const deps = makeDeps();
  deps.config.instanceOwnerId = users.owner.userId;
  const now = '2026-11-01T00:00:00.000Z';
  if (seedGame) {
    deps.db
      .insert(schema.games)
      .values({
        id: chatJob().gameId,
        ownerId: users.owner.userId,
        title: 'Game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
  }
  for (const job of jobs.byId.values()) seedScopeDraft(deps, job);
  deps.registry.chatJobs = jobs.directory;
  if (client) deps.registry.aiurClientFor = () => client;
  return deps;
}

export async function makeChatApp(jobs = jobTable(chatJob()), client?: FakeAiur, seedGame = true) {
  const result = await makeApp(makeChatDeps(jobs, client, seedGame));
  result.deps.registry.principalResolvers.push(async (c) => {
    const user = c.req.header('x-test-user') as keyof typeof users | undefined;
    if (user && user in users) c.set('agentAuthenticated', true);
    return user && user in users ? users[user] : null;
  });
  return { ...result, jobs };
}

export const as = (user: keyof typeof users) => ({ 'x-test-user': user });
