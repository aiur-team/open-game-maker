import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import { migrate, openDb, schema, type Db } from '@ogm/db';
import { skillPack } from '@ogm/game-repo-template';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import type { EnsureResult } from '../../src/fleet/fleet.js';
import { OutcomeUnknownError, type IssuesClient } from '../../src/github/issues.js';
import { createIntake } from '../../src/intake/file-job.js';

const NOW = new Date('2026-11-01T18:00:00.000Z');
const shippedPack = skillPack();

function plan(twoTickets = false) {
  return {
    title: 'Goblin camp',
    summary: 'Add the camp without including a transcript.',
    scope: { included: ['camp'], excluded: ['wall jump'] },
    tickets: [
      { key: 'T1', skills: ['gm-core'], dependsOn: [], acceptanceCriteria: ['loads'] },
      ...(twoTickets ? [{ key: 'T2', skills: ['gm-core'], dependsOn: ['T1'], acceptanceCriteria: ['continues'] }] : []),
    ],
  };
}

function seed(db: Db, twoTickets = false, kind: 'feature' | 'scope' = 'feature') {
  db.insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      // The game's slug keys its daemon and prefixes its lifecycle labels.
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
      kind,
      complexity: kind === 'scope' ? 1 : 3,
      state: 'admitted',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify(
        kind === 'scope'
          ? {
              ...plan(false),
              tickets: [
                {
                  key: 'scope',
                  skills: ['gm-scope-options'],
                  dependsOn: [],
                  acceptanceCriteria: ['agree the scope'],
                },
              ],
            }
          : plan(twoTickets),
      ),
      reservation: JSON.stringify({ amountMicroUsd: 9_000_001, sizeClass: 'large', confidence: 'low' }),
      hardCapMicroUsd: 12_000_000,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  if (kind === 'scope') {
    db.insert(schema.scopeSessions)
      .values({
        id: 's_88000000-0000-4000-8000-000000000001',
        gameId: 'g_1',
        creatorId: 'u_1',
        jobId: 'j_1',
        status: 'open',
        choices: JSON.stringify({
          genre: 'platformer',
          vibe: 'cozy',
          family: 'chunky-low-poly',
          world: 'floating islands',
          players: 'single',
          pov: 'isometric',
        }),
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      })
      .run();
  }
}

type Harness = ReturnType<typeof harness>;

function harness(twoTickets = false, kind: 'feature' | 'scope' = 'feature', prototypeShipped = true) {
  const { sqlite, db } = openDb(':memory:');
  migrate({ sqlite });
  seed(db, twoTickets, kind);
  const calls: string[] = [];
  const labelsByIssue = new Map<number, string[]>();
  const currentLabels = (number: number) => labelsByIssue.get(number) ?? ['complexity:3', 'feature:gm-j_1'];
  let issueNumber = 0;
  const issues: IssuesClient = {
    hasDesignLoopSkill: vi.fn().mockResolvedValue(true),
    ensureLabel: vi.fn(async (_repo, name) => {
      calls.push(`ensure:${name}`);
    }),
    findByMarkers: vi.fn(async () => null),
    create: vi.fn(async (_repo, issue) => {
      issueNumber += 1;
      calls.push(`create:${issueNumber}`);
      expect(issue.labels).toEqual(
        expect.arrayContaining([`complexity:${kind === 'scope' ? 1 : 3}`, 'feature:gm-j_1']),
      );
      labelsByIssue.set(issueNumber, [...issue.labels]);
      return { number: issueNumber, url: `https://github.com/owner/game/issues/${issueNumber}` };
    }),
    labels: vi.fn(async (_repo, number) => [...currentLabels(number)]),
    addLabel: vi.fn(async (_repo, number, label) => {
      calls.push(`label:${number}:${label}`);
      labelsByIssue.set(number, [...new Set([...currentLabels(number), label])]);
    }),
    addLabels: vi.fn(async (_repo, number, names) => {
      calls.push(`label-batch:${number}`);
      labelsByIssue.set(number, [...new Set([...currentLabels(number), ...names])]);
    }),
    removeLabel: vi.fn(async () => undefined),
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
    ensureDaemon: vi.fn<() => Promise<Extract<EnsureResult, { status: 'running' }>>>(async () => ({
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
  };
  const aiurForGame = vi.fn<(daemonSlug: string) => Promise<typeof aiur>>(async () => aiur);
  const intake = createIntake({
    db,
    backend: 'aiur',
    fleet,
    issues,
    aiurForGame,
    skillPack: prototypeShipped
      ? shippedPack
      : { ...shippedPack, discovery: shippedPack.discovery.filter(({ name }) => name !== 'gm-design-loop') },
    coreRepo: 'example/core',
    failJob,
    now: () => NOW,
    sleep: async () => undefined,
    alert: (event) => alerts.push(event),
  });
  return { sqlite, db, calls, issues, aiur, aiurForGame, fleet, intake, alerts, failJob, labelsByIssue };
}

function close(input: Harness) {
  input.intake.stop();
  input.sqlite.close();
}

function routedFeature(skills = ['gm-core']): ReturnType<typeof plan> {
  return {
    ...plan(),
    title: 'Add sound to the pause menu and settings sheet',
    scope: { included: ['use the existing audio'], excluded: ['palette changes'] },
    tickets: [{ key: 'T1', skills, dependsOn: [], acceptanceCriteria: ['keep the existing appearance'] }],
  };
}

function setFeaturePlan(input: Harness, feature = routedFeature()) {
  input.db
    .update(schema.jobs)
    .set({ plan: JSON.stringify(feature) })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
}

describe('fileJob', () => {
  it('files a standalone job without a vendor pin with root instructions and a game label before dispatch', async () => {
    const input = harness();
    input.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, 'g_1')).run();
    setFeaturePlan(input);
    vi.mocked(input.issues.hasDesignLoopSkill).mockResolvedValue(false);
    try {
      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });
      expect(input.issues.hasDesignLoopSkill).not.toHaveBeenCalled();
      expect(input.fleet.ensureDaemon).toHaveBeenCalledWith({ slug: 'castle-run', repo: 'owner/game' }, 'feature');
      expect(input.issues.create).toHaveBeenCalledWith(
        'owner/game',
        expect.objectContaining({
          body: expect.stringContaining('`review/tracks/<track>.json`'),
          labels: expect.arrayContaining(['game:castle-run', 'role:audio', 'role:ui']),
        }),
      );
      const [, issue] = vi.mocked(input.issues.create).mock.calls[0]!;
      expect(issue.labels.filter((label) => label.startsWith('game:'))).toEqual(['game:castle-run']);
      expect(input.calls.indexOf('create:1')).toBeLessThan(input.calls.indexOf('label:1:castle-run:todo'));
    } finally {
      close(input);
    }
  });

  it('refuses a standalone daemon that uses the game label prefix before filing', async () => {
    const input = harness();
    input.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, 'g_1')).run();
    const running = await input.fleet.ensureDaemon();
    input.fleet.ensureDaemon.mockResolvedValue({ ...running, labelPrefix: 'game' });
    try {
      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'capacity' });
      expect(input.alerts).toEqual([
        expect.objectContaining({ reasons: ['standalone daemon tracker label prefix must not be game'] }),
      ]);
      expect(input.issues.create).not.toHaveBeenCalled();
      expect(input.aiur.setSpendCap).not.toHaveBeenCalled();
      expect(input.aiur.refresh).not.toHaveBeenCalled();
    } finally {
      close(input);
    }
  });

  it('does not dispatch a recovered standalone ticket labeled for another game', async () => {
    const input = harness();
    input.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, 'g_1')).run();
    vi.mocked(input.issues.labels).mockResolvedValue(['game:other']);
    try {
      expect(await input.intake.fileJob('j_1')).toEqual({ deferred: 'github' });
      expect(input.calls).not.toContain('label:1:castle-run:todo');
      expect(input.aiur.refresh).not.toHaveBeenCalled();
    } finally {
      close(input);
    }
  });

  it('does not queue a standalone ticket cancelled while adding its game label', async () => {
    const input = harness();
    input.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, 'g_1')).run();
    setFeaturePlan(input);
    vi.mocked(input.issues.findByMarkers).mockResolvedValue({
      number: 1,
      url: 'https://github.com/owner/game/issues/1',
      labels: [],
    });
    vi.mocked(input.issues.addLabel).mockImplementation(async (_repo, _issue, label) => {
      if (label === 'game:castle-run')
        input.db.update(schema.jobs).set({ state: 'cancelled' }).where(eq(schema.jobs.id, 'j_1')).run();
    });
    try {
      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ skipped: 'cancellation_requested' });
      expect(input.issues.addLabel).toHaveBeenCalledWith('owner/game', 1, 'game:castle-run');
      expect(input.issues.addLabels).not.toHaveBeenCalled();
      expect(input.issues.addLabel).not.toHaveBeenCalledWith('owner/game', 1, 'castle-run:todo');
      expect(input.aiur.refresh).not.toHaveBeenCalled();
    } finally {
      close(input);
    }
  });

  it('routes the feature title to game roles before creating and dispatching the issue', async () => {
    const input = harness();
    try {
      setFeaturePlan(input);

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });

      const [, issue] = vi.mocked(input.issues.create).mock.calls[0]!;
      expect(issue.labels.filter((label) => label.startsWith('role:')).sort()).toEqual(['role:audio', 'role:ui']);
      expect(issue.labels).toContain('game:castle-run');
      expect(issue.labels).toContain('phase:mock');
      expect(issue.labels).not.toContain('build-lane:web');
      expect(issue.labels).not.toContain('design:approved');
      for (const label of ['role:audio', 'role:ui', 'game:castle-run']) {
        expect(input.issues.ensureLabel).toHaveBeenCalledWith('owner/game', label);
        expect(input.calls.indexOf(`ensure:${label}`)).toBeLessThan(input.calls.indexOf('create:1'));
      }
      expect(input.calls.indexOf('create:1')).toBeLessThan(input.calls.indexOf('label:1:castle-run:todo'));
      expect(input.issues.addLabels).not.toHaveBeenCalled();
    } finally {
      close(input);
    }
  });

  it('retries feature filing before dispatch when a routed role label cannot be ensured', async () => {
    const input = harness();
    try {
      setFeaturePlan(input);
      await vi.mocked(input.issues.ensureLabel).withImplementation(
        async (_repo, label) => {
          if (label === 'role:ui') throw new Error('role label unavailable');
        },
        async () => {
          await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'github' });
        },
      );
      expect(input.issues.create).not.toHaveBeenCalled();
      expect(input.issues.addLabel).not.toHaveBeenCalled();

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });
      expect(input.issues.create).toHaveBeenCalledTimes(1);
      expect(input.issues.create).toHaveBeenCalledWith(
        'owner/game',
        expect.objectContaining({ labels: expect.arrayContaining(['role:audio', 'role:ui']) }),
      );
    } finally {
      close(input);
    }
  });

  it('honours a mapped role explicitly selected in a feature plan', async () => {
    const input = harness();
    try {
      setFeaturePlan(input, routedFeature(['gm-core', 'role:visual']));

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });

      const [, issue] = vi.mocked(input.issues.create).mock.calls[0]!;
      expect(issue.labels.filter((label) => label.startsWith('role:'))).toEqual(['role:visual']);
      expect(input.issues.ensureLabel).toHaveBeenCalledWith('owner/game', 'role:visual');
    } finally {
      close(input);
    }
  });

  it('routes the full voice ask when the first line matches a different role', async () => {
    const input = harness();
    try {
      const ask = 'Adjust attack timing.\nAdd a pause menu.';
      setFeaturePlan(input, {
        title: 'Adjust attack timing.',
        summary: ask,
        scope: { included: [], excluded: [] },
        tickets: [{ key: 'voice', skills: [], dependsOn: [], acceptanceCriteria: [ask] }],
      });

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });

      const [, issue] = vi.mocked(input.issues.create).mock.calls[0]!;
      expect(issue.labels.filter((label) => label.startsWith('role:')).sort()).toEqual(['role:combat', 'role:ui']);
    } finally {
      close(input);
    }
  });

  it.each([{ criteria: [] }, { criteria: ['The player can return to play'] }])(
    'uses the single-ticket feature summary with acceptance criteria $criteria',
    async ({ criteria }) => {
      const input = harness();
      try {
        setFeaturePlan(input, {
          ...plan(),
          title: 'Improve the game',
          summary: 'Add a pause menu',
          tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: criteria }],
        });

        await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });
        expect(input.issues.create).toHaveBeenCalledWith(
          'owner/game',
          expect.objectContaining({ labels: expect.arrayContaining(['role:ui']) }),
        );
      } finally {
        close(input);
      }
    },
  );

  it.each(['Tighten the presentation', 'Polish the pause menu and level background'])(
    'routes each ticket by its acceptance criteria under the feature title %s',
    async (title) => {
      const input = harness(true);
      try {
        setFeaturePlan(input, {
          ...plan(true),
          title,
          tickets: [
            { key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['Make the pause menu easier to read'] },
            { key: 'T2', skills: [], dependsOn: ['T1'], acceptanceCriteria: ['Replace the background palette'] },
          ],
        });

        await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1, 2] });

        const labels = vi
          .mocked(input.issues.create)
          .mock.calls.map(([, issue]) => issue.labels.filter((label) => label.startsWith('role:')));
        expect(labels).toEqual([['role:ui'], ['role:visual']]);
      } finally {
        close(input);
      }
    },
  );

  it('falls back to the feature title when a ticket has no routable acceptance criteria', async () => {
    const input = harness(true);
    try {
      setFeaturePlan(input, {
        ...plan(true),
        title: 'Polish the pause menu',
        tickets: [
          { key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['Keep the existing look'] },
          { key: 'T2', skills: [], dependsOn: ['T1'], acceptanceCriteria: ['Adjust attack timing'] },
        ],
      });

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1, 2] });
      const labels = vi
        .mocked(input.issues.create)
        .mock.calls.map(([, issue]) => issue.labels.filter((label) => label.startsWith('role:')));
      expect(labels).toEqual([['role:ui'], ['role:combat']]);
    } finally {
      close(input);
    }
  });

  it('does not finalize filing if cancellation arrives during the daemon refresh', async () => {
    const input = harness();
    vi.mocked(input.aiur.refresh).mockImplementation(async () => {
      input.db
        .update(schema.jobTickets)
        .set({ cancelRequestedAt: NOW.toISOString() })
        .where(eq(schema.jobTickets.jobId, 'j_1'))
        .run();
    });
    await input.intake.fileJob('j_1');
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    close(input);
  });
  it('does not pause a job when cancellation arrives before an exhausted-cap response', async () => {
    const input = harness();
    vi.mocked(input.aiur.setSpendCap).mockImplementation(async () => {
      input.db
        .update(schema.jobTickets)
        .set({ cancelRequestedAt: NOW.toISOString() })
        .where(eq(schema.jobTickets.jobId, 'j_1'))
        .run();
      throw new AiurHttpError(409, 'spend_cap_exhausted', 'spent', 'http://127.0.0.1');
    });
    await input.intake.fileJob('j_1');
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    close(input);
  });
  it('does not finish filing after cancellation is requested during the runnable-label write', async () => {
    const input = harness();
    vi.mocked(input.issues.addLabel).mockImplementation(async (_repo, _number, label) => {
      if (label === 'castle-run:todo') {
        input.db
          .update(schema.jobTickets)
          .set({ cancelRequestedAt: NOW.toISOString() })
          .where(eq(schema.jobTickets.jobId, 'j_1'))
          .run();
      }
    });

    await input.intake.fileJob('j_1');
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    expect(input.aiur.refresh).not.toHaveBeenCalled();
    close(input);
  });
  it('does not make a ticket runnable if cancellation arrives while reading its labels', async () => {
    const input = harness();
    vi.mocked(input.issues.labels).mockImplementation(async () => {
      input.db.update(schema.jobs).set({ state: 'cancelled' }).where(eq(schema.jobs.id, 'j_1')).run();
      return [];
    });

    await input.intake.fileJob('j_1');
    expect(input.calls).not.toContain('label:1:castle-run:todo');
    close(input);
  });

  it('does not make a ticket runnable if cancellation arrives while setting its spend cap', async () => {
    const input = harness();
    vi.mocked(input.aiur.setSpendCap).mockImplementation(async (_id, amount) => {
      input.db.update(schema.jobs).set({ state: 'cancelled' }).where(eq(schema.jobs.id, 'j_1')).run();
      return { amount, currency: 'USD' };
    });

    await input.intake.fileJob('j_1');
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('cancelled');
    expect(input.calls).not.toContain('label:1:castle-run:todo');
    close(input);
  });

  it('does not make a ticket runnable if the job was cancelled during issue creation', async () => {
    const input = harness();
    vi.mocked(input.issues.create).mockImplementation(async () => {
      input.db.update(schema.jobs).set({ state: 'cancelled' }).where(eq(schema.jobs.id, 'j_1')).run();
      return { number: 1, url: 'https://github.com/owner/game/issues/1' };
    });

    await input.intake.fileJob('j_1');
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('cancelled');
    expect(input.db.select().from(schema.jobTickets).get()?.terminalState).toBe('cancelled');
    expect(input.calls).not.toContain('label:1:castle-run:todo');
    close(input);
  });
  it('waits when the deployed skill pack has not been updated', async () => {
    const input = harness(false, 'feature', false);
    expect(await input.intake.fileJob('j_1')).toEqual({ deferred: 'aiur' });
    expect(input.issues.create).not.toHaveBeenCalled();
    close(input);
  });
  it('waits for the target game core to include gm-design-loop before filing', async () => {
    const input = harness();
    vi.mocked(input.issues.hasDesignLoopSkill).mockResolvedValue(false);
    expect(await input.intake.fileJob('j_1')).toEqual({ deferred: 'github' });
    expect(input.issues.create).not.toHaveBeenCalled();
    expect(input.fleet.ensureDaemon).not.toHaveBeenCalled();
    close(input);
  });
  it('defers repair filing until triage is ready, then files only the redacted triage ticket', async () => {
    const input = harness();
    input.db.update(schema.jobs).set({ kind: 'repair' }).where(eq(schema.jobs.id, 'j_1')).run();
    input.db
      .insert(schema.reports)
      .values({
        id: 'r_10000000-0000-4000-8000-000000000001',
        gameId: 'g_1',
        buildHash: 'a'.repeat(64),
        text: 'private creator words',
        signature: 'b'.repeat(64),
        route: 'game_repair',
        reproduction: 'crash_with_error',
        jobId: 'j_1',
        bundleKey: 'sha256:' + 'c'.repeat(64),
        reporterId: 'u_1',
        createdAt: NOW.toISOString(),
      })
      .run();

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'triage' });
    expect(input.fleet.ensureDaemon).not.toHaveBeenCalled();

    const body = [
      'Repair crash in draft (dddddddd)',
      '',
      '## Context',
      'Release: draft',
      `Signature: ${'d'.repeat(64)}`,
      'Reproduction: reproduces_with_error',
      'gm-report:r_10000000-0000-4000-8000-000000000001',
      'gm-job:j_1',
      '',
      '## Load skills',
      '- gm-repair',
      '- gm-verify',
      '',
      '## Acceptance',
      `- the promise test \`promises/${'d'.repeat(64)}.spec.ts\` passes; gm check and gm test green`,
    ].join('\n');
    input.db
      .update(schema.reports)
      .set({
        triageState: 'ready',
        triageSignature: 'd'.repeat(64),
        triageJson: JSON.stringify({
          status: 'triaged',
          result: {
            reportId: 'r_10000000-0000-4000-8000-000000000001',
            replay: {
              class: 'reproduces_with_error',
              durationMs: 15,
            },
            signature: 'd'.repeat(64),
            diagnosticsKey: 'sha256:' + 'e'.repeat(64),
            ticket: { title: 'Repair: crash in draft (dddddddd)', body, labels: ['kind:repair'] },
            promise: {
              specPath: `promises/${'d'.repeat(64)}.spec.ts`,
              replayPath: `promises/${'d'.repeat(64)}.replay.json`,
            },
          },
        }),
      })
      .where(eq(schema.reports.jobId, 'j_1'))
      .run();

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });
    const issue = vi.mocked(input.issues.create).mock.calls[0]?.[1];
    expect(issue).toMatchObject({ title: 'Repair: crash in draft (dddddddd)' });
    expect(issue?.body).toContain('gm-report:r_10000000-0000-4000-8000-000000000001');
    expect(issue?.body.match(/<!-- gm-job:/g)).toHaveLength(1);
    expect(issue?.body).toContain('gm-ticket:repair');
    expect(issue?.body).not.toContain('private creator words');
    close(input);
  });

  it('files a scope ticket with its session marker before making it runnable', async () => {
    const input = harness(false, 'scope');

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });

    const issue = vi.mocked(input.issues.create).mock.calls[0]?.[1];
    expect(issue?.body).toContain('gm-ticket:scope');
    expect(issue?.body).toContain('gm-scope:s_88000000-0000-4000-8000-000000000001');
    expect(issue?.body).toContain('## Load skills\n- gm-scope-options');
    expect(input.calls).toEqual([
      'ensure:feature:gm-j_1',
      'ensure:castle-run:todo',
      'ensure:slot:creator',
      'ensure:priority:1',
      'create:1',
      'cap:1:9.000001',
      'label:1:slot:creator',
      'label:1:priority:1',
      'label:1:castle-run:todo',
      'refresh',
    ]);
    expect(input.db.select().from(schema.scopeSessions).get()?.ticket).toBe('1');
    // The daemon is keyed by the game's slug, not its repository: two games in one instance repo get their own daemon.
    expect(input.fleet.ensureDaemon).toHaveBeenCalledWith({ slug: 'castle-run', repo: 'owner/game' }, 'feature');
    close(input);
  });

  it('files every ticket with spend caps before todo, then refreshes once and marks the job filed', async () => {
    const input = harness(true);

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1, 2] });

    expect(input.calls).toEqual([
      'ensure:feature:gm-j_1',
      'ensure:castle-run:todo',
      'ensure:slot:creator',
      'ensure:priority:1',
      'ensure:phase:mock',
      'ensure:model:low',
      'create:1',
      'create:2',
      'cap:1:9.000001',
      'label:1:slot:creator',
      'label:1:priority:1',
      'label:1:castle-run:todo',
      'cap:2:9.000001',
      'label:2:slot:creator',
      'label:2:priority:1',
      'label:2:castle-run:todo',
      'refresh',
    ]);
    expect(input.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()).toMatchObject({
      state: 'filed',
      aiurRepo: 'owner/game',
      aiurIssueNumber: 1,
      aiurSpendCapMicroUsd: 9_000_001,
    });
    expect(input.db.select().from(schema.jobTickets).all()).toHaveLength(2);
    for (const [, issue] of input.issues.create.mock.calls)
      expect(issue.labels).toEqual(expect.arrayContaining(['phase:mock', 'model:low']));

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ skipped: 'state:filed' });
    expect(input.issues.create).toHaveBeenCalledTimes(2);
    close(input);
  });

  it('leaves an earlier ticket in error when it advances during filing', async () => {
    const input = harness(true);
    try {
      const setSpendCap = vi.mocked(input.aiur.setSpendCap);
      setSpendCap.mockImplementation(async (id, amount) => {
        if (id === '2') {
          const labels = input.labelsByIssue.get(1)!;
          expect(labels).toContain('castle-run:todo');
          input.labelsByIssue.set(1, [...labels.filter((label) => label !== 'castle-run:todo'), 'castle-run:error']);
        }
        return { amount, currency: 'USD' };
      });

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1, 2] });
      expect(input.aiur.refresh).toHaveBeenCalledExactlyOnceWith();
      expect(input.labelsByIssue.get(1)).toContain('castle-run:error');
      expect(input.labelsByIssue.get(1)).not.toContain('castle-run:todo');
    } finally {
      close(input);
    }
  });

  // #1270: Dusk Helm shares the open-games daemon (`blobs`), which reads `agent:` labels. A `dusk-helm:todo` ticket
  // would sit unworked, and the cap and refresh must reach the daemon that will work it.
  it('files a game that shares a registered daemon with that daemon’s label prefix and client', async () => {
    const input = harness();
    const running = await input.fleet.ensureDaemon();
    input.fleet.ensureDaemon.mockResolvedValue({
      ...running,
      daemon: { ...running.daemon, slug: 'blobs' },
      labelPrefix: 'agent',
    });

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });

    expect(input.calls).toContain('label:1:agent:todo');
    expect(input.calls.filter((call) => call.includes('castle-run:todo'))).toEqual([]);
    expect(input.aiurForGame).toHaveBeenCalledWith('blobs');
    close(input);
  });

  it.each([
    { slug: 'renamed-castle', path: 'games/castle-run', labelPrefix: 'agent', gameLabels: ['game:castle-run'] },
    { slug: 'renamed-castle', path: 'games/castle-run', labelPrefix: undefined, gameLabels: [] },
    { slug: 'a'.repeat(46), path: `games/${'a'.repeat(46)}`, labelPrefix: 'agent', gameLabels: [] },
  ])(
    'keeps feature routing labels valid at "$path" with registered prefix "$labelPrefix"',
    async ({ slug, path, labelPrefix, gameLabels }) => {
      const input = harness();
      try {
        input.db.update(schema.games).set({ slug, githubPath: path }).where(eq(schema.games.id, 'g_1')).run();
        const running = await input.fleet.ensureDaemon();
        input.fleet.ensureDaemon.mockResolvedValue({ ...running, labelPrefix });
        vi.mocked(input.issues.ensureLabel).mockImplementation(async (_repo, label) => {
          if (label.length > 50) throw new Error('GitHub label exceeds 50 characters');
        });
        setFeaturePlan(input);

        await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });

        const [, issue] = vi.mocked(input.issues.create).mock.calls[0]!;
        expect(issue.labels).toContain('role:ui');
        expect(issue.labels.filter((label) => label.startsWith('game:'))).toEqual(gameLabels);
        expect(input.calls).toContain(`label:1:${labelPrefix ?? slug}:todo`);
      } finally {
        close(input);
      }
    },
  );

  it('resumes from a durable issue row with cap, todo, and a refresh only', async () => {
    const input = harness();
    input.db
      .insert(schema.jobTickets)
      .values({ jobId: 'j_1', key: 'T1', issueNumber: 7, repo: 'owner/game', sig: 'sig' })
      .run();

    await input.intake.fileJob('j_1');

    expect(input.issues.create).not.toHaveBeenCalled();
    expect(input.calls).toEqual([
      'ensure:feature:gm-j_1',
      'ensure:castle-run:todo',
      'ensure:slot:creator',
      'ensure:priority:1',
      'ensure:phase:mock',
      'ensure:model:low',
      'cap:7:9.000001',
      'label:7:slot:creator',
      'label:7:priority:1',
      'label:7:castle-run:todo',
      'refresh',
    ]);
    expect(input.db.select().from(schema.jobTickets).get()).toMatchObject({
      issueNumber: 7,
      capSetAt: NOW.toISOString(),
      todoAt: NOW.toISOString(),
      filedAt: NOW.toISOString(),
    });
    close(input);
  });

  it('retries routing a recovered issue before making it runnable', async () => {
    const input = harness();
    try {
      setFeaturePlan(input);
      input.db
        .insert(schema.jobTickets)
        .values({ jobId: 'j_1', key: 'T1', issueNumber: 7, repo: 'owner/game', sig: 'sig' })
        .run();
      const addLabels = vi.mocked(input.issues.addLabels);
      addLabels.mockRejectedValueOnce(new Error('label write unavailable'));

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'github' });
      expect(input.issues.addLabel).not.toHaveBeenCalledWith('owner/game', 7, 'castle-run:todo');
      expect(input.aiur.refresh).not.toHaveBeenCalled();
      expect(input.db.select().from(schema.jobTickets).get()?.todoAt).toBeNull();
      addLabels.mockClear();

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [7] });

      expect(input.issues.create).not.toHaveBeenCalled();
      expect(addLabels).toHaveBeenCalledTimes(1);
      const [repo, number, labels] = addLabels.mock.calls[0]!;
      expect([repo, number, [...labels].sort()]).toEqual([
        'owner/game',
        7,
        ['game:castle-run', 'role:audio', 'role:ui'],
      ]);
      const batch = input.calls.indexOf('label-batch:7');
      for (const label of labels) {
        expect(input.issues.ensureLabel).toHaveBeenCalledWith('owner/game', label);
        expect(input.calls.lastIndexOf(`ensure:${label}`)).toBeLessThan(batch);
      }
      expect(input.calls.indexOf('label:7:castle-run:todo')).toBeGreaterThan(batch);
    } finally {
      close(input);
    }
  });

  it('preserves existing roles and lifecycle states during recovery', async () => {
    const input = harness();
    try {
      const feature = routedFeature();
      const keys = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
      setFeaturePlan(input, { ...feature, tickets: keys.map((key) => ({ ...feature.tickets[0]!, key })) });
      input.db
        .insert(schema.jobTickets)
        .values(keys.map((key, index) => ({ jobId: 'j_1', key, issueNumber: 7 + index, repo: 'owner/game', sig: key })))
        .run();
      input.labelsByIssue.set(8, ['role:visual']);
      input.labelsByIssue.set(9, ['castle-run:todo', 'slot:creator', 'priority:1']);
      input.labelsByIssue.set(10, ['castle-run:in-progress', 'slot:creator', 'priority:1']);
      input.labelsByIssue.set(11, ['Castle-Run: CI Wait', 'slot:creator', 'priority:1']);
      input.labelsByIssue.set(12, ['castle-run:error', 'slot:creator', 'priority:1']);
      input.labelsByIssue.set(13, ['castle-run:closed', 'slot:creator', 'priority:1']);
      for (const key of ['T6', 'T8']) {
        input.db
          .update(schema.jobTickets)
          .set({ todoAt: NOW.toISOString() })
          .where(eq(schema.jobTickets.key, key))
          .run();
      }

      await expect(input.intake.fileJob('j_1')).resolves.toEqual({
        filed: true,
        issues: [7, 8, 9, 10, 11, 12, 13, 14],
      });

      const addLabels = vi.mocked(input.issues.addLabels);
      expect(addLabels).toHaveBeenCalledTimes(1);
      expect(addLabels).toHaveBeenCalledWith('owner/game', 7, expect.arrayContaining(['role:audio', 'role:ui']));
      expect(input.labelsByIssue.get(8)?.filter((label) => label.startsWith('role:'))).toEqual(['role:visual']);
      expect(input.labelsByIssue.get(9)).toEqual(['castle-run:todo', 'slot:creator', 'priority:1']);
      expect(input.labelsByIssue.get(10)).toEqual(['castle-run:in-progress', 'slot:creator', 'priority:1']);
      expect(input.labelsByIssue.get(11)).toEqual(['Castle-Run: CI Wait', 'slot:creator', 'priority:1']);
      expect(input.labelsByIssue.get(13)).toEqual(['castle-run:closed', 'slot:creator', 'priority:1']);
      expect(input.issues.addLabel).not.toHaveBeenCalledWith('owner/game', 9, expect.any(String));
      expect(input.issues.addLabel).not.toHaveBeenCalledWith('owner/game', 10, expect.any(String));
      expect(input.issues.addLabel).not.toHaveBeenCalledWith('owner/game', 14, expect.any(String));
      expect(input.aiur.refresh).toHaveBeenCalledExactlyOnceWith();
    } finally {
      close(input);
    }
  });

  it('labels recovered creator tickets for the reserved lane before making them runnable', async () => {
    const input = harness();
    input.db
      .insert(schema.jobTickets)
      .values({ jobId: 'j_1', key: 'T1', issueNumber: 7, repo: 'owner/game', sig: 'sig' })
      .run();
    await input.intake.fileJob('j_1');
    expect(input.calls).toContain('ensure:slot:creator');
    expect(input.calls).toContain('ensure:priority:1');
    expect(input.calls.indexOf('label:7:slot:creator')).toBeLessThan(input.calls.indexOf('label:7:castle-run:todo'));
    expect(input.calls.indexOf('label:7:priority:1')).toBeLessThan(input.calls.indexOf('label:7:castle-run:todo'));
    expect(input.calls).toContain('label:7:slot:creator');
    expect(input.calls).toContain('label:7:priority:1');
    close(input);
  });

  it('reconciles an outcome-unknown create by marker before continuing', async () => {
    const input = harness();
    vi.mocked(input.issues.findByMarkers)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ number: 12, url: 'https://github.com/owner/game/issues/12', labels: [] });
    vi.mocked(input.issues.create).mockRejectedValueOnce(new OutcomeUnknownError('owner/game', 'j_1', 'T1'));

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [12] });
    expect(input.calls).toEqual([
      'ensure:feature:gm-j_1',
      'ensure:castle-run:todo',
      'ensure:slot:creator',
      'ensure:priority:1',
      'ensure:phase:mock',
      'ensure:model:low',
      'cap:12:9.000001',
      'label:12:slot:creator',
      'label:12:priority:1',
      'label:12:castle-run:todo',
      'refresh',
    ]);
    close(input);
  });

  it('leaves the job admitted when the daemon has not observed the new ticket after three cap attempts', async () => {
    const input = harness();
    vi.mocked(input.aiur.setSpendCap).mockRejectedValue(
      new AiurHttpError(404, 'ticket_not_found', 'not found', 'http://127.0.0.1:4101'),
    );

    await input.intake.fileJob('j_1');

    expect(input.aiur.setSpendCap).toHaveBeenCalledTimes(3);
    expect(input.issues.addLabel).not.toHaveBeenCalled();
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    expect(input.alerts).toEqual([expect.objectContaining({ code: 'spend_cap_failed', jobId: 'j_1' })]);
    close(input);
  });

  it('pauses the job when a reused ticket has exhausted its spend cap', async () => {
    const input = harness();
    vi.mocked(input.aiur.setSpendCap).mockRejectedValueOnce(
      new AiurHttpError(409, 'spend_cap_exhausted', 'spent', 'http://127.0.0.1:4101'),
    );

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'aiur' });

    expect(input.issues.addLabel).not.toHaveBeenCalled();
    expect(input.db.select().from(schema.jobs).get()).toMatchObject({
      state: 'paused_budget',
      pausedReason: 'budget_exhausted',
    });
    close(input);
  });

  it('recovers an admitted job older than the sweep threshold', async () => {
    const input = harness();
    input.db.update(schema.jobs).set({ updatedAt: '2026-11-01T17:58:59.000Z' }).where(eq(schema.jobs.id, 'j_1')).run();

    await input.intake.sweep();

    expect(input.db.select().from(schema.jobs).get()?.state).toBe('filed');
    expect(input.calls).toContain('refresh');
    close(input);
  });

  it('files nothing while waiting for capacity', async () => {
    const input = harness();
    input.fleet.ensureDaemon.mockResolvedValueOnce({ status: 'waiting_capacity', live: 4 });

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'capacity' });
    expect(input.issues.ensureLabel).not.toHaveBeenCalled();
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    close(input);
  });

  it('keeps a request queued while no worker can take it, alerts once, and files it by itself later', async () => {
    const input = harness();
    const stopped = { status: 'stopped' as const, reasons: ['config drift: tracker.github.allowed_users'] };
    input.fleet.ensureDaemon.mockResolvedValueOnce(stopped).mockResolvedValueOnce(stopped);
    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'capacity' });
    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'capacity' });
    const row = () => input.db.select().from(schema.jobs).get();
    expect(row()).toMatchObject({ state: 'admitted', failureReasons: '["preflight_studio_not_ready"]' });
    expect(input.failJob).not.toHaveBeenCalled();
    expect(input.issues.ensureLabel).not.toHaveBeenCalled();
    expect(input.alerts).toEqual([
      expect.objectContaining({ code: 'preflight_failed', reasons: ['config drift: tracker.github.allowed_users'] }),
    ]);
    await expect(input.intake.fileJob('j_1')).resolves.toMatchObject({ filed: true });
    expect(row()).toMatchObject({ state: 'filed', failureReasons: null });
    close(input);
  });

  it('retains the slot when preflight fails after a ticket was recorded', async () => {
    const input = harness();
    input.db
      .insert(schema.jobTickets)
      .values({ jobId: 'j_1', key: 'T1', issueNumber: 1, repo: 'owner/game', sig: 'sig' })
      .run();
    input.fleet.ensureDaemon.mockResolvedValueOnce({ status: 'stopped', reasons: ['daemon unavailable'] });

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'aiur' });
    expect(input.failJob).not.toHaveBeenCalled();
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    close(input);
  });

  it('marks the job filed when the best-effort refresh fails', async () => {
    const input = harness();
    vi.mocked(input.aiur.refresh).mockRejectedValueOnce(new Error('offline'));

    await expect(input.intake.fileJob('j_1')).resolves.toEqual({ filed: true, issues: [1] });
    expect(input.db.select().from(schema.jobs).get()?.state).toBe('filed');
    expect(input.alerts).toEqual([expect.objectContaining({ code: 'nudge_failed', jobId: 'j_1' })]);
    close(input);
  });
});
