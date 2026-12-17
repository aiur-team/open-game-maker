import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AiurClient, Decision } from '@ogm/aiur-client';
import { decisionKeyFromMarker } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { captureRoundTrack } from './capture-track.js';
import { answerRound, latestRoundForTicket } from './store.js';
import { recordOlderFeedback } from './older-feedback.js';

export function verdictOf(
  decision: Decision,
  ownerId: string,
): { verdict: 'approved' | 'needs_work' | 'kill'; notes: string | null; reReview?: boolean } | null {
  const answer = decision.active_answer ?? decision.answer;
  if (!answer) return null;
  const actor = answer.actor;
  if (
    !actor ||
    typeof actor !== 'object' ||
    !('kind' in actor) ||
    actor.kind !== 'operator' ||
    !('id' in actor) ||
    actor.id !== ownerId
  )
    return null;
  let option = answer.selected_option_id ?? answer.option_id ?? answer.option;
  let response: unknown = answer.custom_response;
  if (typeof response === 'string') {
    try {
      const parsed: unknown = JSON.parse(response);
      if (
        parsed &&
        typeof parsed === 'object' &&
        ((!option && ('answers' in parsed || 'notes' in parsed)) ||
          ('kind' in parsed &&
            parsed.kind === 'question_answers' &&
            'answers' in parsed &&
            Array.isArray(parsed.answers)))
      )
        response = parsed;
    } catch {
      /* plain creator note */
    }
  }
  const generalNote =
    typeof response === 'string'
      ? response
      : response && typeof response === 'object' && 'notes' in response && typeof response.notes === 'string'
        ? response.notes
        : null;
  const optionNotes =
    response && typeof response === 'object' && 'answers' in response && Array.isArray(response.answers)
      ? response.answers.flatMap((item: unknown) => {
          if (!item || typeof item !== 'object') return [];
          const note =
            'note' in item && typeof item.note === 'string'
              ? item.note
              : 'reason' in item && typeof item.reason === 'string'
                ? item.reason
                : '';
          if (!note.trim()) return [];
          const id = 'option_id' in item && typeof item.option_id === 'string' ? item.option_id : '';
          if ('verdict' in item && item.verdict === 'dislike' && ['needs_work', 'kill'].includes(id)) return [];
          const label = decision.options?.find((option) => option.id === id)?.label ?? id;
          return [label ? `${label}: ${note.trim()}` : note.trim()];
        })
      : [];
  const notes = optionNotes.length ? [generalNote, ...optionNotes].filter(Boolean).join('\n') : generalNote;
  if (
    decision.options?.some((option) => option.id === 'needs_work') &&
    option !== 'kill' &&
    response &&
    typeof response === 'object' &&
    'answers' in response &&
    Array.isArray(response.answers) &&
    response.answers.length > 0 &&
    !response.answers.some(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        'option_id' in item &&
        item.option_id === 'kill' &&
        'verdict' in item &&
        item.verdict === 'like',
    ) &&
    response.answers.some(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        'verdict' in item &&
        item.verdict === 'dislike' &&
        (!('option_id' in item) || !['needs_work', 'kill'].includes(String(item.option_id))),
    )
  )
    option = 'needs_work';
  if (!option && response && typeof response === 'object' && 'answers' in response && Array.isArray(response.answers)) {
    const selected = response.answers.filter(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        'verdict' in item &&
        item.verdict === 'like' &&
        'option_id' in item &&
        ['approved', 'needs_work', 'kill'].includes(String(item.option_id)),
    );
    if (selected.length === 1) option = selected[0].option_id as string;
    else if (
      (notes?.trim() || ('reReview' in response && response.reReview === true)) &&
      decision.options?.some((item) => item.id === 'needs_work')
    )
      option = 'needs_work';
  }
  if (option !== 'approved' && option !== 'needs_work' && option !== 'kill') return null;
  const reReview =
    response && typeof response === 'object' && 'reReview' in response && typeof response.reReview === 'boolean'
      ? response.reReview
      : undefined;
  return { verdict: option, notes, reReview };
}

// A Command opts in with `--key <round-id>` and explicit verdict option IDs. Only the game owner's answer counts.
export async function syncCommandVerdicts(
  db: Db,
  clientForGame: (gameId: string) => Promise<Pick<AiurClient, 'decisions'>>,
  now: () => string,
  log: (line: Record<string, unknown>) => void,
): Promise<void> {
  const rounds = db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        isNull(schema.reviewRounds.verdict),
        sql`NOT EXISTS (SELECT 1 FROM review_dismissals WHERE round_id = ${schema.reviewRounds.id})`,
        sql`NOT EXISTS (SELECT 1 FROM older_review_feedback WHERE round_id = ${schema.reviewRounds.id})`,
      ),
    )
    .all();
  for (const round of rounds) {
    if (round.track === 'prototype-publish') continue;
    try {
      const game = db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
      if (!game?.ownerId) continue;
      const client = await clientForGame(round.gameId);
      const decisions = await client.decisions({ ticket: round.ticket, limit: 100 }, AbortSignal.timeout(15000));
      const matching = decisions
        .filter(
          (decision) =>
            decision.ticket.identifier === round.ticket &&
            decisionKeyFromMarker(decision.context?.long_context_markdown) === round.id,
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!matching) continue;
      const verdict = verdictOf(matching, game.ownerId);
      if (verdict) {
        if (
          latestRoundForTicket(db, round.gameId, round.ticket)?.id === round.id &&
          (verdict.verdict === 'needs_work' || verdict.notes?.trim()) &&
          verdict.reReview === false
        )
          await captureRoundTrack({ db, log }, round);
        db.transaction((tx) => {
          if (latestRoundForTicket(tx, round.gameId, round.ticket)?.id !== round.id)
            recordOlderFeedback(tx, round.gameId, round.id, {
              verdict: verdict.verdict,
              note: verdict.notes,
              reReview: verdict.reReview,
            });
          else answerRound(tx, round.gameId, round.id, { ...verdict, source: 'command', at: now() });
        });
      }
    } catch (error) {
      log({ event: 'review_command_sync_error', roundId: round.id, error: (error as Error).name });
    }
  }
}
