import { describe, expect, it } from 'vitest';

import { oneCardPerRound } from './one-card-per-round';
import type { ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';

function round(id: string, ticket: string, postedAt: string, extra: Record<string, unknown> = {}): WorkerReview {
  return {
    kind: 'round',
    gameId: 'g1',
    round: { id, ticket, postedAt, question: 'Which look?', media: [], superseded: false, ...extra },
  };
}

function command(decision_id: string, ticket: string | null, opened_at: string, extra = {}): ReviewCommand {
  return {
    job_id: null,
    ticket,
    title: 'Pick a look',
    command_id: decision_id,
    decision_id,
    version: 1,
    question: 'Which look?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    blocking: false,
    opened_at,
    game_id: 'g1',
    game_title: 'Blobs',
    ...extra,
  } as ReviewCommand;
}

// Kevin answered the same ticket round twice because a round and a worker Command each made a card (#2153).
describe('one in-app card per ticket round', () => {
  it('shows one card when a round and its Command both carry the round', () => {
    const { reviews, commands } = oneCardPerRound(
      [round('r1', '12', '2026-12-07T10:00:00Z')],
      [command('dec_a', '12', '2026-12-07T10:00:01Z', { review_round_id: 'r1' })],
    );
    expect(reviews.map((item) => item.kind === 'round' && item.round.id)).toEqual(['r1']);
    expect(commands).toEqual([]);
  });

  it('shows one card for two posts of the same ticket round', () => {
    const cards = oneCardPerRound(
      [],
      [command('dec_a', '12', '2026-12-07T10:00:00Z'), command('dec_b', '12', '2026-12-07T10:02:00Z')],
    );
    expect(cards.commands.map((item) => item.decision_id)).toEqual(['dec_b']);
  });

  // Distinct decisions often share a prompt like "Which is best?"; only identical options mark a repeat post.
  it('keeps two decisions with the same wording but different options', () => {
    const cards = oneCardPerRound(
      [],
      [
        command('dec_a', '12', '2026-12-07T10:00:00Z'),
        command('dec_b', '12', '2026-12-07T10:02:00Z', { options: [{ id: 'serif', label: 'Serif' }] }),
      ],
    );
    expect(cards.commands.map((item) => item.decision_id)).toEqual(['dec_a', 'dec_b']);
  });

  it('lets a new round replace the previous round card', () => {
    const { reviews } = oneCardPerRound(
      [round('r2', '12', '2026-12-07T11:00:00Z'), round('r1', '12', '2026-12-07T10:00:00Z', { superseded: true })],
      [],
    );
    expect(reviews.map((item) => item.kind === 'round' && item.round.id)).toEqual(['r2']);
  });

  it('lets a new round replace a Command left open from the previous round', () => {
    const { reviews, commands } = oneCardPerRound(
      [round('r2', '12', '2026-12-07T11:00:00Z')],
      [command('dec_old', '12', '2026-12-07T10:00:00Z', { review_round_id: 'r1' })],
    );
    expect(reviews).toHaveLength(1);
    expect(commands).toEqual([]);
  });

  // A worker's separate question must stay answerable, or the worker waits on a card nobody can see.
  it('keeps a distinct question on the same ticket, even one the round only names', () => {
    const { reviews, commands } = oneCardPerRound(
      [round('r1', '12', '2026-12-07T10:00:00Z', { decisionIds: ['dec_font'] })],
      [
        command('dec_font', '12', '2026-12-07T11:00:00Z', { question: 'Which font?' }),
        command('dec_name', '12', '2026-12-07T09:00:00Z', { question: 'Which name?' }),
      ],
    );
    expect(reviews).toHaveLength(1);
    expect(commands.map((item) => item.decision_id)).toEqual(['dec_font', 'dec_name']);
  });

  it('keeps other tickets, other games and Commands outside any round', () => {
    const other = { ...round('r9', '12', '2026-12-07T10:00:00Z'), gameId: 'g2' } as WorkerReview;
    const { reviews, commands } = oneCardPerRound(
      [round('r1', '12', '2026-12-07T10:00:00Z'), round('r3', '13', '2026-12-07T10:00:00Z'), other],
      [
        command('dec_free', null, '2026-12-07T11:00:00Z'),
        command('dec_same', null, '2026-12-07T11:00:00Z'),
        command('dec_13', '13', '2026-12-07T11:00:00Z'),
        { ...command('dec_g2', '12', '2026-12-07T11:00:00Z'), game_id: 'g2' } as ReviewCommand,
      ],
    );
    expect(reviews).toHaveLength(3);
    expect(commands.map((item) => item.decision_id)).toEqual(['dec_free', 'dec_same', 'dec_13', 'dec_g2']);
  });
});
