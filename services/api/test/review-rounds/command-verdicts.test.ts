import { expect, it, vi } from 'vitest';
import type { AiurClient, Decision } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { decisionKeyMarker } from '@ogm/contracts';
import { syncCommandVerdicts } from '../../src/review-rounds/command-verdicts.js';
import { getRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, OWNER, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps, seedAccounts } from '../helpers.js';

it('records a keyed older-round command as feedback without changing either round', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const row = {
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art' as const,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
  };
  postRound(deps.db, { ...row, id: 'old', round: 1, postedAt: '2026-01-01T00:00:00Z' });
  postRound(deps.db, { ...row, id: 'new', round: 2, postedAt: '2026-01-02T00:00:00Z' });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01T00:01:00Z',
        context: { long_context_markdown: decisionKeyMarker('old') },
        answer: { selected_option_id: 'kill', actor: { kind: 'operator', id: OWNER } },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-03T00:00:00Z',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'old')?.verdict).toBeNull();
  expect(getRound(deps.db, GAME, 'new')?.verdict).toBeNull();
  expect(deps.db.select().from(schema.olderReviewFeedback).get()).toMatchObject({ roundId: 'old', verdict: 'kill' });
});

it.each([OWNER, 'administrator'])(
  'accepts only an owner’s or administrator’s keyed verdict: %s',
  async (answeredBy) => {
    const deps = makeDeps();
    seedDesignGame(deps);
    const account = { platformRole: 'none', capability: 'creator', kind: 'user' } as const;
    seedAccounts(deps, [
      { ...account, userId: 'someone-else', email: 'maker@example.test' },
      { ...account, userId: 'administrator', email: 'admin@example.test', platformRole: 'admin' },
    ]);
    postRound(deps.db, {
      id: 'round',
      gameId: GAME,
      track: 'art',
      phase: 'concept',
      category: 'art',
      round: 1,
      ticket: '42',
      sha: 'a'.repeat(40),
      media: '[]',
      postedAt: '2026-01-01T00:00:00Z',
    });
    const decision = {
      ticket: { identifier: '42' },
      created_at: '2026-01-01T00:01:00Z',
      context: { long_context_markdown: decisionKeyMarker('round') },
      answer: {
        selected_option_id: 'needs_work',
        custom_response: '  Fix this.  ',
        actor: { kind: 'operator', id: 'someone-else' },
      },
    } as unknown as Decision;
    const decisions = vi.fn(async () => [decision]);
    const client = { decisions } as unknown as AiurClient;
    const sync = () =>
      syncCommandVerdicts(
        deps.db,
        async () => client,
        () => '2026-01-01T01:00:00Z',
        () => {},
      );
    await sync();
    expect(decisions).toHaveBeenCalledWith({ ticket: '42', limit: 100 }, expect.any(AbortSignal));
    expect(getRound(deps.db, GAME, 'round')?.verdict).toBeNull();
    (decision.answer as unknown as { actor: { id: string } }).actor.id = answeredBy;
    await sync();
    expect(getRound(deps.db, GAME, 'round')).toMatchObject({
      verdict: 'needs_work',
      notes: '  Fix this.  ',
      verdictSource: 'command',
    });
  },
);

it.each(['42', 'null', '"quoted"', '{"notes":"literal"}'])('preserves JSON-shaped creator notes: %s', async (note) => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01T00:01:00Z',
        context: { long_context_markdown: decisionKeyMarker('round') },
        answer: { selected_option_id: 'needs_work', custom_response: note, actor: { kind: 'operator', id: OWNER } },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-01T01:00:00Z',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'round')?.notes).toBe(note);
});

it.each([
  {
    selected: undefined,
    answers: [
      { option_id: 'approved', verdict: 'like' },
      { option_id: 'needs_work', verdict: 'dislike', reason: 'Already good' },
    ],
    verdict: 'approved',
  },
  {
    selected: undefined,
    answers: [
      { option_id: 'approved', verdict: 'like' },
      { option_id: 'kill', verdict: 'dislike', reason: 'Keep it' },
    ],
    verdict: 'approved',
  },
  { selected: 'kill', answers: [{ option_id: 'a', verdict: 'dislike' }], verdict: 'kill' },
  {
    selected: undefined,
    answers: [
      { option_id: 'kill', verdict: 'like' },
      { option_id: 'a', verdict: 'dislike' },
    ],
    verdict: 'kill',
  },
])('preserves explicit verdict $verdict among other votes', async ({ selected, answers, verdict }) => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'choice',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01',
        context: { long_context_markdown: decisionKeyMarker('choice') },
        options: [
          { id: 'approved', label: 'Looks right' },
          { id: 'needs_work', label: 'Needs work' },
          { id: 'kill', label: 'Stop' },
          { id: 'a', label: 'Tower' },
        ],
        answer: {
          selected_option_id: selected,
          custom_response: JSON.stringify({ kind: 'question_answers', answers }),
          actor: { kind: 'operator', id: OWNER },
        },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-02',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'choice')?.verdict).toBe(verdict);
});

it('preserves labeled option feedback and treats mixed votes as changes', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'mixed',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01',
        context: { long_context_markdown: decisionKeyMarker('mixed') },
        options: [
          { id: 'approved', label: 'Looks right' },
          { id: 'needs_work', label: 'Needs work' },
          { id: 'a', label: 'Tower' },
          { id: 'b', label: 'Gate' },
        ],
        answer: {
          custom_response: JSON.stringify({
            kind: 'question_answers',
            answers: [
              { option_id: 'approved', verdict: 'like' },
              { option_id: 'a', verdict: 'like', note: 'Make taller' },
              { option_id: 'b', verdict: 'dislike', reason: 'Make darker' },
            ],
            reReview: false,
          }),
          actor: { kind: 'operator', id: OWNER },
        },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-02',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'mixed')).toMatchObject({
    verdict: 'needs_work',
    notes: 'Tower: Make taller\nGate: Make darker',
    reReview: false,
  });
});

it('preserves a re-review flag in a structured command response even when an option is selected', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01',
        context: { long_context_markdown: decisionKeyMarker('round') },
        answer: {
          selected_option_id: 'needs_work',
          custom_response: JSON.stringify({
            kind: 'question_answers',
            answers: [{ option_id: 'needs_work', verdict: 'like' }],
            notes: 'blue',
            reReview: true,
          }),
          actor: { kind: 'operator', id: OWNER },
        },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-02',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'round')).toMatchObject({ verdict: 'needs_work', notes: 'blue', reReview: true });
});

it('continues accepting older structured answers without a kind field', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'legacy',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01',
        context: { long_context_markdown: decisionKeyMarker('legacy') },
        answer: {
          custom_response: JSON.stringify({ answers: [{ option_id: 'needs_work', verdict: 'like' }], notes: 'blue' }),
          actor: { kind: 'operator', id: OWNER },
        },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-02',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'legacy')).toMatchObject({ verdict: 'needs_work', notes: 'blue', reReview: null });
});

it('does not turn a keyed A/B choice without a needs-work option into a verdict', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'choice',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01',
        context: { long_context_markdown: decisionKeyMarker('choice') },
        options: [{ id: 'a', label: 'A' }],
        answer: {
          custom_response: JSON.stringify({
            kind: 'question_answers',
            answers: [{ option_id: 'a', verdict: 'dislike' }],
            reReview: true,
          }),
          actor: { kind: 'operator', id: OWNER },
        },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-02',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'choice')?.verdict).toBeNull();
});
