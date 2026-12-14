import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import { advanceChanged } from '../../src/review-rounds/advance-changed.js';
import { answerRound, consumeRound, getRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('waits for integration and dispatches the next phase once', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const track = {
    id: 'art',
    category: 'art' as const,
    phases: [
      { id: 'mock', ticket: '42', template: 'mock' },
      { id: 'build', template: 'Build it' },
    ],
  };
  postRound(deps.db, {
    id: 'r',
    gameId: GAME,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  answerRound(deps.db, GAME, 'r', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  consumeRound(deps.db, GAME, 'r', 'run', '2026-01-03');
  deps.db
    .update(schema.reviewRounds)
    .set({ changedPerNotesSha: 'b'.repeat(40) })
    .run();
  const round = getRound(deps.db, GAME, 'r')!;
  deps.db.insert(schema.appMeta).values({ key: 'review:changed-pr:r:42', value: '8' }).run();
  const issues = {
    integrated: vi.fn().mockResolvedValue(false),
    setFidelity: vi.fn().mockResolvedValue(undefined),
    held: vi.fn().mockResolvedValue(false),
    close: vi.fn().mockResolvedValue(undefined),
  };
  let delivered = false;
  const delivery = {
    findMarker: vi.fn(async () => (delivered ? { runId: 'next' } : null)),
    rework: vi.fn(async () => {
      delivered = true;
    }),
  };
  const input = { db: deps.db, round, track, repo: 'owner/repo', issues, delivery };
  await advanceChanged(input);
  expect(delivery.rework).not.toHaveBeenCalled();
  issues.integrated.mockResolvedValue(true);
  delivery.findMarker.mockImplementationOnce(async () => {
    issues.held.mockResolvedValueOnce(true);
    return null;
  });
  await expect(advanceChanged(input)).rejects.toThrow('review_ticket_held');
  expect(issues.setFidelity).not.toHaveBeenCalled();
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .some((row) => row.key === 'review:changed-transition:r'),
  ).toBe(false);
  await advanceChanged(input);
  await advanceChanged(input);
  await advanceChanged(input);
  expect(delivery.rework).toHaveBeenCalledOnce();
  expect(issues.setFidelity).toHaveBeenCalledWith('owner/repo', '42', 'build', 'xhigh');
});

it('settles phase advancement when a closed ticket starts a replacement conversation', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const track = {
    id: 'art',
    category: 'art' as const,
    phases: [
      { id: 'mock', ticket: '42', template: 'mock' },
      { id: 'build', template: 'Build it' },
    ],
  };
  postRound(deps.db, {
    id: 'closed-advance',
    gameId: GAME,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  answerRound(deps.db, GAME, 'closed-advance', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  consumeRound(deps.db, GAME, 'closed-advance', 'run', '2026-01-03');
  deps.db
    .update(schema.reviewRounds)
    .set({ changedPerNotesSha: 'b'.repeat(40) })
    .run();
  deps.db.insert(schema.appMeta).values({ key: 'review:changed-pr:closed-advance:42', value: '8' }).run();
  const issues = {
    integrated: vi.fn().mockResolvedValue(true),
    setFidelity: vi.fn().mockResolvedValue(undefined),
    held: vi.fn().mockResolvedValue(false),
    close: vi.fn(),
  };
  const delivery = {
    findMarker: vi.fn().mockResolvedValue({ runId: null, pending: false, terminal: true }),
    rework: vi.fn().mockResolvedValue('review-follow-up:conversation-1'),
  };

  await advanceChanged({
    db: deps.db,
    round: getRound(deps.db, GAME, 'closed-advance')!,
    track,
    repo: 'owner/repo',
    issues,
    delivery,
  });

  expect(delivery.rework).toHaveBeenCalledOnce();
  expect(delivery.rework.mock.calls[0]?.[2]?.id).toBe('closed-advance');
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .some((row) => row.key === 'review:changed-advance:closed-advance' && row.value === 'b'.repeat(40)),
  ).toBe(true);
});

it('leaves a final changed round open after merge', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const track = { id: 'art', category: 'art' as const, phases: [{ id: 'build', ticket: '42', template: 'build' }] };
  postRound(deps.db, {
    id: 'final',
    gameId: GAME,
    track: 'art',
    phase: 'build',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  answerRound(deps.db, GAME, 'final', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  consumeRound(deps.db, GAME, 'final', 'run', '2026-01-03');
  const sha = 'b'.repeat(40);
  deps.db.update(schema.reviewRounds).set({ changedPerNotesSha: sha }).run();
  deps.db.insert(schema.appMeta).values({ key: 'review:changed-pr:final:42', value: '8' }).run();
  const issues = {
    integrated: vi.fn().mockResolvedValue(false),
    setFidelity: vi.fn(),
    held: vi.fn().mockResolvedValue(false),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const input = {
    db: deps.db,
    round: getRound(deps.db, GAME, 'final')!,
    track,
    repo: 'owner/repo',
    issues,
    delivery: { findMarker: vi.fn(), rework: vi.fn() },
  };
  await advanceChanged(input);
  expect(issues.close).not.toHaveBeenCalled();
  issues.integrated.mockResolvedValue(true);
  await advanceChanged(input);
  expect(issues.close).not.toHaveBeenCalled();
});

it('does not settle a stale commit when a newer completion arrives during integration', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const track = { id: 'art', category: 'art' as const, phases: [{ id: 'build', ticket: '42', template: 'build' }] };
  postRound(deps.db, {
    id: 'race',
    gameId: GAME,
    track: 'art',
    phase: 'build',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  answerRound(deps.db, GAME, 'race', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  consumeRound(deps.db, GAME, 'race', 'run', '2026-01-03');
  deps.db
    .update(schema.reviewRounds)
    .set({ changedPerNotesSha: 'b'.repeat(40) })
    .run();
  deps.db.insert(schema.appMeta).values({ key: 'review:changed-pr:race:42', value: '8' }).run();
  const issues = {
    integrated: vi.fn(async () => {
      deps.db
        .update(schema.reviewRounds)
        .set({ changedPerNotesSha: 'c'.repeat(40) })
        .run();
      return true;
    }),
    setFidelity: vi.fn(),
    held: vi.fn().mockResolvedValue(false),
    close: vi.fn(),
  };
  await advanceChanged({
    db: deps.db,
    round: getRound(deps.db, GAME, 'race')!,
    track,
    repo: 'owner/repo',
    issues,
    delivery: { findMarker: vi.fn(), rework: vi.fn() },
  });
  expect(issues.close).not.toHaveBeenCalled();
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .some((row) => row.key === 'review:changed-advance:race'),
  ).toBe(false);
});

it('does not advance when another round arrives during the integration check', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const track = {
    id: 'art',
    category: 'art' as const,
    phases: [
      { id: 'mock', ticket: '42', template: 'mock' },
      { id: 'build', template: 'build' },
    ],
  };
  const first = {
    id: 'old',
    gameId: GAME,
    track: 'art',
    phase: 'mock',
    category: 'art' as const,
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  };
  postRound(deps.db, first);
  answerRound(deps.db, GAME, 'old', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  consumeRound(deps.db, GAME, 'old', 'run', '2026-01-03');
  deps.db
    .update(schema.reviewRounds)
    .set({ changedPerNotesSha: 'b'.repeat(40) })
    .run();
  deps.db.insert(schema.appMeta).values({ key: 'review:changed-pr:old:42', value: '8' }).run();
  const issues = {
    integrated: vi.fn(async () => {
      postRound(deps.db, { ...first, id: 'new', round: 2, postedAt: '2026-01-04' });
      return true;
    }),
    setFidelity: vi.fn(),
    held: vi.fn().mockResolvedValue(false),
    close: vi.fn(),
  };
  const rework = vi.fn();
  await advanceChanged({
    db: deps.db,
    round: getRound(deps.db, GAME, 'old')!,
    track,
    repo: 'owner/repo',
    issues,
    delivery: { findMarker: vi.fn(), rework },
  });
  expect(issues.setFidelity).not.toHaveBeenCalled();
  expect(rework).not.toHaveBeenCalled();
});
