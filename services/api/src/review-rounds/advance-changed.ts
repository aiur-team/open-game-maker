import { and, desc, eq } from 'drizzle-orm';
import { FidelityPhase, phaseEffort, type ReviewTrack } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { assignPhaseOwner, otherPhaseInProgress, phaseOwner } from './owners.js';
import type { ReviewRound } from './store.js';
import type { ReworkDelivery } from './rework.js';
import type { ReviewIssues } from './issues.js';

// The changed verdict uses a second outbox marker: the original rework intent is already consumed.
export async function advanceChanged(input: {
  db: Db;
  round: ReviewRound;
  track: ReviewTrack;
  repo: string;
  issues: Pick<ReviewIssues, 'integrated' | 'setFidelity' | 'close' | 'held'>;
  delivery: ReworkDelivery;
}): Promise<void> {
  const { db, round, track, repo, issues, delivery } = input;
  if (round.verdict !== 'needs_work' || round.reReview !== false || !round.changedPerNotesSha || !round.consumedByRun)
    throw new Error('review_change_not_completed');
  if (
    phaseOwner(db, round.gameId, track, round.phase) !== round.ticket ||
    track.id !== round.track ||
    track.category !== round.category
  )
    throw new Error('review_phase_owner_mismatch');
  const latest = db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.gameId, round.gameId),
        eq(schema.reviewRounds.ticket, round.ticket),
        eq(schema.reviewRounds.track, round.track),
        eq(schema.reviewRounds.phase, round.phase),
      ),
    )
    .orderBy(desc(schema.reviewRounds.round))
    .get();
  if (latest?.id !== round.id) return;
  const index = track.phases.findIndex((phase) => phase.id === round.phase);
  if (index < 0) throw new Error('review_phase_missing');
  const key = `review:changed-advance:${round.id}`;
  const alreadyAdvanced =
    db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get()?.value === round.changedPerNotesSha;
  const pr = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${round.ticket}`))
    .get();
  const prNumber = Number(pr?.value);
  if (!pr || !Number.isSafeInteger(prNumber) || prNumber < 1) return;
  if (!(await issues.integrated(repo, round.changedPerNotesSha, prNumber))) return;
  const current = db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, round.id)).get();
  const currentPr = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${round.ticket}`))
    .get();
  if (current?.changedPerNotesSha !== round.changedPerNotesSha || currentPr?.value !== pr.value) return;
  const next = track.phases[index + 1];
  const marker = `<!-- gm-review-changed-next:${round.id} -->`;
  const found = next && !alreadyAdvanced ? await delivery.findMarker(round.ticket, marker) : null;
  // Check immediately before taking the durable transition lock. A refusal must
  // leave the round editable, and there is no asynchronous gap before locking.
  if (next && !alreadyAdvanced && (await issues.held(repo, round.ticket))) throw new Error('review_ticket_held');
  const locked = db.transaction((tx) => {
    const latest = tx
      .select()
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, round.gameId),
          eq(schema.reviewRounds.ticket, round.ticket),
          eq(schema.reviewRounds.track, round.track),
          eq(schema.reviewRounds.phase, round.phase),
        ),
      )
      .orderBy(desc(schema.reviewRounds.round))
      .get();
    const currentPr = tx
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${round.ticket}`))
      .get();
    if (
      latest?.id !== round.id ||
      latest.changedPerNotesSha !== round.changedPerNotesSha ||
      currentPr?.value !== pr.value
    )
      return false;
    const lock = tx
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, `review:changed-transition:${round.id}`))
      .get();
    if (lock && lock.value !== round.changedPerNotesSha) return false;
    tx.insert(schema.appMeta)
      .values({ key: `review:changed-transition:${round.id}`, value: round.changedPerNotesSha! })
      .onConflictDoNothing()
      .run();
    return true;
  });
  if (!locked) return;
  if (next && !alreadyAdvanced) {
    if (otherPhaseInProgress(db, round)) return;
    const parsed = FidelityPhase.safeParse(next.id);
    const rung = parsed.success ? parsed.data : FidelityPhase.options[index + 1];
    if (!rung) throw new Error('review_phase_rung_unknown');
    const effort = phaseEffort(next, index + 1);
    assignPhaseOwner(db, {
      gameId: round.gameId,
      track: round.track,
      phase: next.id,
      ticket: round.ticket,
      sourceRoundId: round.id,
    });
    let replacementRun: string | void = undefined;
    if (!found || found.terminal) {
      await issues.setFidelity(repo, round.ticket, rung, effort);
      replacementRun = await delivery.rework(
        round.ticket,
        [
          marker,
          `Continue on this ticket with phase ${next.id} (${rung}, ${effort}).`,
          next.template,
          `Changed per notes: ${round.id}`,
          `Commit: ${round.changedPerNotesSha}`,
        ].join('\n\n'),
        round,
      );
      if (!replacementRun) return;
    }
    if (!replacementRun && !found?.runId) return;
  }
  db.transaction((tx) => {
    const current = tx.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, round.id)).get();
    const currentPr = tx
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${round.ticket}`))
      .get();
    const latest = tx
      .select()
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, round.gameId),
          eq(schema.reviewRounds.ticket, round.ticket),
          eq(schema.reviewRounds.track, round.track),
          eq(schema.reviewRounds.phase, round.phase),
        ),
      )
      .orderBy(desc(schema.reviewRounds.round))
      .get();
    if (
      current?.changedPerNotesSha !== round.changedPerNotesSha ||
      currentPr?.value !== pr.value ||
      latest?.id !== round.id
    )
      return;
    tx.insert(schema.appMeta)
      .values({ key, value: round.changedPerNotesSha! })
      .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: round.changedPerNotesSha! } })
      .run();
  });
  const saved = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
  if (saved?.value !== round.changedPerNotesSha) return;
  db.insert(schema.appMeta)
    .values({ key: `review:changed-close:${round.id}`, value: round.changedPerNotesSha })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: round.changedPerNotesSha } })
    .run();
}
