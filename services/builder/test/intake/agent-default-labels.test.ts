import type { AiurClient } from '@ogm/aiur-client';
import { migrate, openDb, schema, type Db } from '@ogm/db';
import { skillPack } from '@ogm/game-repo-template';
import { describe, expect, it, vi } from 'vitest';

import type { IssuesClient } from '../../src/github/issues.js';
import { createIntake } from '../../src/intake/file-job.js';
import { creatorDefaultLabels } from '../../src/intake/render.js';

const NOW = new Date('2026-12-17T18:00:00.000Z');

function seed(db: Db) {
  db.insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      slug: 'castle-run',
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
      kind: 'feature',
      complexity: 3,
      state: 'admitted',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Torch light flicker',
        summary: 'Make the cellar torches flicker.',
        scope: { included: ['torches'], excluded: [] },
        tickets: [{ key: 'T1', skills: ['gm-core'], dependsOn: [], acceptanceCriteria: ['flickers'] }],
      }),
      reservation: JSON.stringify({ amountMicroUsd: 1_000_000, sizeClass: 'small', confidence: 'low' }),
      hardCapMicroUsd: 2_000_000,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
}

function setDefault(db: Db, userId: string, model: string | null, effort: 'low' | 'xhigh' | null) {
  db.insert(schema.agentDefaults)
    .values({ userId, backend: 'codex', model, effort, updatedAt: NOW.toISOString() })
    .run();
}

async function fileFeature(withDefault: boolean) {
  const { sqlite, db } = openDb(':memory:');
  migrate({ sqlite });
  seed(db);
  if (withDefault) setDefault(db, 'u_1', 'gpt-6.1-terra', 'xhigh');
  const created: string[][] = [];
  const ensured: string[] = [];
  const issues: IssuesClient = {
    hasDesignLoopSkill: vi.fn().mockResolvedValue(true),
    ensureLabel: vi.fn(async (_repo, name) => void ensured.push(name)),
    findByMarkers: vi.fn(async () => null),
    create: vi.fn(async (_repo, issue) => {
      created.push([...issue.labels]);
      return { number: created.length, url: `https://github.com/owner/game/issues/${created.length}` };
    }),
    labels: vi.fn(async (_repo, number) => created[number - 1] ?? []),
    addLabel: vi.fn(async () => undefined),
    addLabels: vi.fn(async () => undefined),
    removeLabel: vi.fn(async () => undefined),
    setStateLabel: vi.fn(async () => undefined),
  };
  const aiur: Pick<AiurClient, 'setSpendCap' | 'refresh'> = {
    setSpendCap: vi.fn(async (_id, usd) => ({ amount: usd, currency: 'USD' })),
    refresh: vi.fn(async () => undefined),
  };
  const intake = createIntake({
    db,
    backend: 'aiur',
    fleet: {
      ensureDaemon: vi.fn(async () => ({
        status: 'running' as const,
        daemon: {
          slug: 'castle-run',
          repo: 'owner/game',
          checkoutPath: '/srv/ogm/owner-game',
          unit: 'ogm-aiur@owner-game.service',
          envFile: '/srv/ogm/owner-game.env',
          port: 4101,
          clientToken: 'token',
          status: 'running' as const,
        },
      })),
    },
    issues,
    aiurForGame: vi.fn(async () => aiur),
    skillPack: skillPack(),
    coreRepo: 'example/core',
    failJob: vi.fn(),
    now: () => NOW,
    sleep: async () => undefined,
  });
  try {
    await expect(intake.fileJob('j_1')).resolves.toMatchObject({ filed: true });
  } finally {
    intake.stop();
    sqlite.close();
  }
  return { labels: created[0]!, ensured };
}

describe("a creator's account-wide default reaches aiur (#2158)", () => {
  it("labels the creator's next ticket with their model and class, and keeps the mock phase's effort", async () => {
    const { labels, ensured } = await fileFeature(true);
    expect(labels).toContain('model:codex-gpt-6.1-terra');
    expect(ensured).toContain('model:codex-gpt-6.1-terra');
    // aiur takes the first effort label: the workflow's `model:low` for a mock round wins over the default.
    expect(labels).toContain('model:low');
    expect(labels).not.toContain('model:xhigh');
  });

  it('leaves routing to aiur for a creator who never chose', async () => {
    const { labels } = await fileFeature(false);
    expect(labels.filter((label) => label.startsWith('model:'))).toEqual(['model:low']);
  });

  it('adds the effort when the workflow set none, and never a second backend', () => {
    const { sqlite, db } = openDb(':memory:');
    migrate({ sqlite });
    try {
      setDefault(db, 'u_1', null, 'xhigh');
      expect(creatorDefaultLabels(db, { creatorId: 'u_1' }, ['complexity:2'])).toEqual(['model:codex', 'model:xhigh']);
      expect(creatorDefaultLabels(db, { creatorId: 'u_1' }, ['model:claude-opus-5-5'])).toEqual(['model:xhigh']);
      expect(creatorDefaultLabels(db, { creatorId: 'u_2' }, [])).toEqual([]);
    } finally {
      sqlite.close();
    }
  });
});
