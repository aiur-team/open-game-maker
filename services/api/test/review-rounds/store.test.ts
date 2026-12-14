import { describe, expect, it } from 'vitest';
import { schema } from '@ogm/db';

import {
  answerRound,
  consumeRound,
  getRound,
  latestRoundForTicket,
  postRound,
  submitRound,
} from '../../src/review-rounds/store.js';
import { makeDeps } from '../helpers.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';

function setup() {
  const deps = makeDeps();
  seedDesignGame(deps);
  const round = {
    id: 'round-1',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art' as const,
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-11-14T00:00:00Z',
  };
  postRound(deps.db, round);
  return { deps, round };
}

describe('review round posting', () => {
  it('keeps prototype publish rounds out of ordinary ticket lookup', () => {
    const { deps, round } = setup();
    postRound(deps.db, {
      ...round,
      id: 'publish-round',
      track: 'prototype-publish',
      media: JSON.stringify([{ kind: 'build', ref: 'build_1' }]),
    });
    expect(latestRoundForTicket(deps.db, GAME, '42')?.id).toBe(round.id);
  });

  it('treats approval with a note as changes on the current fidelity rung', () => {
    const { deps, round } = setup();
    postRound(deps.db, { ...round, id: 'mock', phase: 'mock' });
    const answer = { verdict: 'approved' as const, notes: 'Add stars', source: 'preview' as const, at: '2026-11-14' };
    expect(answerRound(deps.db, GAME, 'mock', answer)).toBe(true);
    expect(answerRound(deps.db, GAME, 'mock', answer)).toBe(true);
    expect(getRound(deps.db, GAME, 'mock')).toMatchObject({ verdict: 'needs_work', notes: 'Add stars' });
  });
  it('keeps an explicitly requested re-review on an approval in any phase', () => {
    const { deps, round } = setup();
    expect(
      answerRound(deps.db, GAME, round.id, {
        verdict: 'approved',
        notes: null,
        reReview: true,
        source: 'command',
        at: '2026-11-14',
      }),
    ).toBe(true);
    expect(getRound(deps.db, GAME, round.id)).toMatchObject({ verdict: 'needs_work', reReview: true });
  });
  it('accepts an identical retry of an approval recorded before upgrade', () => {
    const { deps, round } = setup();
    postRound(deps.db, {
      ...round,
      id: 'legacy',
      phase: 'mock',
      verdict: 'approved',
      notes: 'Good',
      verdictSource: 'preview',
      verdictAt: '2026-11-14',
    });
    expect(
      answerRound(deps.db, GAME, 'legacy', { verdict: 'approved', notes: 'Good', source: 'preview', at: '2026-11-14' }),
    ).toBe(true);
  });
  it('does not attach one preview build to two rounds', () => {
    const { deps } = setup();
    const input = {
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'game',
      phase: 'concept',
      category: 'gameplay' as const,
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'build' as const, ref: 'preview-1' }],
      question: 'Is it fun?',
    };
    submitRound(deps.db, GAME, input);
    expect(() => submitRound(deps.db, GAME, { ...input, id: 'd9428888-122b-4b0e-b1c8-9f7900000002' })).toThrow(
      'review_build_already_used',
    );
  });

  it('backfills effort when retrying a legacy submission', () => {
    const { deps } = setup();
    const submission = {
      id: 'd9428888-122b-4b0e-b1c8-9f7900000009',
      track: 'art',
      phase: 'mock',
      category: 'art' as const,
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'still' as const, ref: 'mock' }],
    };
    expect(submitRound(deps.db, GAME, submission).effort).toBeNull();
    expect(submitRound(deps.db, GAME, submission, 'low').effort).toBe('low');
  });

  it('reuses an identical submission id and refuses conflicting retries', () => {
    const { deps } = setup();
    const submission = {
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'sound',
      phase: 'cue',
      category: 'sound' as const,
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'clip' as const, ref: 'clip.mp4', hasAudio: true }],
    };
    const first = submitRound(deps.db, GAME, submission, 'low');
    expect(first.effort).toBe('low');
    expect(submitRound(deps.db, GAME, submission, 'low')).toEqual(first);
    expect(() => submitRound(deps.db, GAME, submission, 'xhigh')).toThrow('review_submission_conflict');
    expect(() => submitRound(deps.db, GAME, { ...submission, ticket: '43' })).toThrow('review_submission_conflict');
    const next = { ...submission, id: 'd9428888-122b-4b0e-b1c8-9f7900000002' };
    expect(() => submitRound(deps.db, GAME, next)).toThrow('review_phase_not_ready');
    answerRound(deps.db, GAME, first.id, {
      verdict: 'needs_work',
      notes: null,
      source: 'preview',
      at: '2026-01-01T01:00:00Z',
    });
    expect(() => submitRound(deps.db, GAME, next)).toThrow('review_phase_not_ready');
    consumeRound(deps.db, GAME, first.id, 'run-1', '2026-01-01T01:01:00Z');
    expect(submitRound(deps.db, GAME, next).round).toBe(2);
    answerRound(deps.db, GAME, next.id, {
      verdict: 'approved',
      notes: null,
      source: 'preview',
      at: '2026-01-01T02:00:00Z',
    });
    expect(() => submitRound(deps.db, GAME, { ...next, id: 'd9428888-122b-4b0e-b1c8-9f7900000003' })).toThrow(
      'review_phase_not_ready',
    );
  });
});

describe('review rounds', () => {
  it('keeps each round and rejects duplicate phase and round identities', () => {
    const { deps, round } = setup();
    expect(() => postRound(deps.db, { ...round, id: 'another' })).toThrow();
    postRound(deps.db, { ...round, id: 'round-2', round: 2 });
    expect(getRound(deps.db, GAME, round.id)?.round).toBe(1);
    expect(getRound(deps.db, GAME, 'round-2')?.round).toBe(2);
  });

  it('records one immutable answer and treats duplicate delivery as a retry', () => {
    const { deps, round } = setup();
    expect(consumeRound(deps.db, GAME, round.id, 'early', '2026-11-14T00:30:00Z')).toBe(false);
    const answer = {
      verdict: 'needs_work' as const,
      notes: 'Keep this\nexactly.',
      source: 'preview' as const,
      at: '2026-11-14T01:00:00Z',
    };
    expect(answerRound(deps.db, GAME, round.id, answer)).toBe(true);
    expect(answerRound(deps.db, GAME, round.id, answer)).toBe(true);
    expect(answerRound(deps.db, GAME, round.id, { ...answer, verdict: 'approved', notes: null })).toBe(false);
    expect(getRound(deps.db, GAME, round.id)).toMatchObject({ verdict: 'needs_work', notes: answer.notes });
    expect(consumeRound(deps.db, GAME, round.id, 'run-1', answer.at)).toBe(true);
    expect(consumeRound(deps.db, GAME, round.id, 'run-2', answer.at)).toBe(false);
    expect(getRound(deps.db, GAME, round.id)?.consumedByRun).toBe('run-1');
  });
});

it('refuses a new round once the merged completion has begun advancing', () => {
  const { deps } = setup();
  const submission = {
    id: 'd9428888-122b-4b0e-b1c8-9f7900000041',
    track: 'sound',
    phase: 'cue',
    category: 'sound' as const,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: [{ kind: 'clip' as const, ref: 'clip.mp4', hasAudio: true }],
  };
  submitRound(deps.db, GAME, submission);
  answerRound(deps.db, GAME, submission.id, {
    verdict: 'needs_work',
    notes: 'blue',
    reReview: false,
    source: 'command',
    at: '2026-01-01',
  });
  consumeRound(deps.db, GAME, submission.id, 'run', '2026-01-02');
  deps.db
    .insert(schema.appMeta)
    .values({ key: `review:changed-transition:${submission.id}`, value: 'b'.repeat(40) })
    .run();
  expect(() => submitRound(deps.db, GAME, { ...submission, id: 'd9428888-122b-4b0e-b1c8-9f7900000042' })).toThrow(
    'review_phase_not_ready',
  );
});
