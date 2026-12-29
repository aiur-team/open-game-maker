import { createWorkEventLog } from '@ogm/builder';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import type { AiurClient } from '@ogm/aiur-client';
import { reviewDeliveryGuards } from '../../src/review-rounds/delivery-source.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { dispatchWorkVerdicts } from '../../src/review-rounds/work-verdicts.js';
import { makeDeps } from '../helpers.js';

const at = '2026-12-18T10:00:00.000Z';
const ref: WorkRef = { repo: 'example/games', issue: 12 };

function setup(state: WorkFacts['state'] = 'in_progress', backend: 'work' | 'aiur' = 'work') {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Demo',
      slug: 'demo',
      visibility: 'private',
      repoVisibility: 'private',
      githubOwner: 'example',
      githubRepo: 'games',
      githubPath: 'games/demo',
      createdAt: at,
    })
    .run();
  deps.db
    .insert(schema.reviewRounds)
    .values({
      id: 'round-1',
      gameId: 'g_1',
      track: 'look',
      phase: 'mock',
      category: 'art',
      round: 1,
      ticket: '12',
      sha: 'abc',
      media: '[]',
      postedAt: at,
      verdict: 'needs_work',
      notes: 'Make the road wider still',
      reReview: true,
      verdictAt: at,
      verdictSource: 'command',
    })
    .run();
  const events = createWorkEventLog(deps.db);
  if (backend === 'work') events.record(ref, 'ticket.queued', {});
  const facts = { current: { state, held: false, blocked: false, reasons: [], updatedAt: at } as WorkFacts };
  const runner = {
    read: vi.fn(async () => facts.current),
    message: vi.fn(async (to: WorkRef, text: string, key: string) => {
      events.record(to, 'message.posted', { key, text });
      return { ref: to, key, generation: 1, applied: true, at };
    }),
    file: vi.fn(async () => ({ repo: ref.repo, issue: 30 })),
    start: vi.fn(async (to: WorkRef, key: string) => ({ ref: to, key, generation: 1, applied: true, at })),
    cancel: vi.fn(),
  } satisfies WorkRunner;
  const pass = () => dispatchWorkVerdicts({ db: deps.db, runner, log: () => undefined, now: () => at });
  const round = () => deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, 'round-1')).get()!;
  const intent = () => deps.db.select().from(schema.reviewDispatchIntents).get();
  return { deps, runner, facts, events, pass, round, intent };
}

it('marks the follow-up of an outside ticket as not the studio’s', async () => {
  const { deps, runner, pass } = setup('closed');
  deps.db
    .insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'new_game',
      complexity: 1,
      reservation: '{}',
      hardCapMicroUsd: 1,
      start: 'now',
      slot: 'new_game',
      state: 'filed',
      worker: 'external',
      plan: '{}',
      createdAt: at,
      updatedAt: at,
    })
    .run();
  deps.db
    .insert(schema.jobTickets)
    .values({ jobId: 'j_1', key: 'T1', issueNumber: ref.issue, repo: ref.repo, sig: 'a' })
    .run();
  await pass();
  expect(runner.file.mock.calls[0]![0]).toMatchObject({ labels: ['game:demo', 'worker:external'] });
});

// A thumbs down with words must reach the worker with aiur stopped (#3432): the aiur review sync is off then.
describe('review verdicts on app-filed work', () => {
  it('messages an open ticket once, and counts the verdict consumed only after the worker reads it', async () => {
    const { runner, events, pass, round, intent } = setup();
    await pass();
    await pass();
    expect(runner.message).toHaveBeenCalledOnce();
    expect(runner.message.mock.calls[0]![0]).toEqual(ref);
    expect(runner.message.mock.calls[0]![1]).toContain('Make the road wider still');
    expect(intent()).toMatchObject({ state: 'delivered' });
    expect(round().consumedByRun).toBeNull();

    events.record(ref, 'message.consumed', { key: runner.message.mock.calls[0]![2] });
    await pass();
    expect(intent()).toMatchObject({ state: 'consumed' });
    expect(round().consumedByRun).toMatch(/^work:/);
    expect(runner.file).not.toHaveBeenCalled();
  });

  it('files one follow-up for a closed ticket with the notes as its first message, and queues it', async () => {
    const { runner, pass, round } = setup('closed');
    await pass();
    await pass();
    expect(runner.file).toHaveBeenCalledOnce();
    const filing = runner.file.mock.calls[0]![0];
    // GitHub carries no private words: the notes go only through the runner's message.
    expect(JSON.stringify(filing)).not.toContain('Make the road wider still');
    expect(filing).toMatchObject({ repo: ref.repo, labels: ['game:demo'] });
    expect(runner.message).toHaveBeenCalledExactlyOnceWith(
      { repo: ref.repo, issue: 30 },
      expect.stringContaining('Make the road wider still'),
      expect.any(String),
    );
    expect(runner.start).toHaveBeenCalledExactlyOnceWith({ repo: ref.repo, issue: 30 }, expect.any(String));
    expect(round().consumedByRun).toBe('work:example/games#30');
  });

  it('hands the notes to a follow-up when the ticket closes before its worker read them', async () => {
    const { runner, facts, pass, round } = setup();
    await pass();
    facts.current = { ...facts.current, state: 'closed', outcome: 'delivered' };
    await pass();
    expect(runner.file).toHaveBeenCalledOnce();
    expect(round().consumedByRun).toBe('work:example/games#30');
  });

  it('leaves an aiur ticket to the aiur review sync, and the aiur sync leaves a work ticket alone', async () => {
    const aiurSide = setup('in_progress', 'aiur');
    await aiurSide.pass();
    expect(aiurSide.runner.message).not.toHaveBeenCalled();

    const { deps } = setup();
    const rework = vi.fn();
    const sync = createReviewSync({
      db: deps.db,
      issues: {
        held: vi.fn().mockResolvedValue(false),
        legacyStarted: vi.fn(),
        integrated: vi.fn(),
        setFidelity: vi.fn(),
        close: vi.fn(),
        cancel: vi.fn(),
      },
      clientForGame: async () =>
        ({
          rework,
          ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
        }) as unknown as AiurClient,
      // Production's guard: the API wires it into the review sync in main.ts.
      mayDeliver: reviewDeliveryGuards(deps).mayDeliver,
      log: () => {},
    });
    await sync();
    expect(rework).not.toHaveBeenCalled();
  });
});
