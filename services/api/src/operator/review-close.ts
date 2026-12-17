import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { reviewAllowsClose, reviewApprovalsSettled } from '../review-rounds/close-gate.js';
import { phaseOwner } from '../review-rounds/owners.js';
import { listTracks, reviewCheckout } from '../review-rounds/tracks.js';
import { reviewDaemonForGame } from '../review-rounds/daemon.js';
import { ensureCommit } from './ensure-commit.js';

export const operatorReviewCloseRoutes = new Hono<ApiBindings>().get('/games/:ref/review-close/:ticket', async (c) => {
  requireOperator(c);
  const deps = c.get('deps');
  const game = findGameBySlugOrId(deps.db, c.req.param('ref'));
  if (!game) throw new HttpError(404, 'game_not_found');
  const daemon = reviewDaemonForGame(deps.db, game.id);
  if (!daemon || game.githubPath == null) throw new HttpError(503, 'review_tracks_unavailable');
  const ticket = c.req.param('ticket');
  if (!/^[1-9][0-9]*$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
  const sha = c.req.query('sha');
  if (!sha || !/^[0-9a-f]{40}$/u.test(sha)) throw new HttpError(400, 'invalid_sha');
  const checkout = await reviewCheckout(daemon.checkoutPath, ticket, daemon.repo);
  await ensureCommit(checkout, sha);
  // Seed first-phase owners from the committed definitions before deciding that a ticket is untracked.
  const reviewedTracks = await listTracks(checkout, game.githubPath, sha);
  const currentTracks = await listTracks(checkout, game.githubPath);
  for (const track of [...reviewedTracks, ...currentTracks]) {
    const first = track.phases[0];
    if (first) phaseOwner(deps.db, game.id, track, first.id);
  }
  const owners = deps.db
    .select()
    .from(schema.reviewPhaseOwners)
    .where(eq(schema.reviewPhaseOwners.gameId, game.id))
    .all();
  const rounds = deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.gameId, game.id)).all();
  const intents = deps.db
    .select()
    .from(schema.reviewDispatchIntents)
    .where(eq(schema.reviewDispatchIntents.ticket, ticket))
    .all();
  const integratedChanges = new Set<string>();
  for (const round of rounds) {
    if (round.ticket !== ticket || !round.changedPerNotesSha) continue;
    const verified = deps.db
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, `review:changed-advance:${round.id}`))
      .get();
    if (verified?.value === round.changedPerNotesSha) integratedChanges.add(round.changedPerNotesSha);
  }
  const completedChangesHaveSuccessors = rounds.every((round) => {
    if (round.ticket !== ticket || !round.changedPerNotesSha || !integratedChanges.has(round.changedPerNotesSha))
      return true;
    const latest = rounds
      .filter(
        (candidate) =>
          candidate.ticket === ticket && candidate.track === round.track && candidate.phase === round.phase,
      )
      .sort((a, b) => b.round - a.round)[0];
    if (latest?.id !== round.id) return true;
    const track = reviewedTracks.find((candidate) => candidate.id === round.track);
    const index = track?.phases.findIndex((phase) => phase.id === round.phase) ?? -1;
    if (!track || index < 0) return false;
    const next = track.phases[index + 1];
    return !next || owners.some((owner) => owner.track === round.track && owner.phase === next.id);
  });
  const allowed =
    completedChangesHaveSuccessors &&
    reviewApprovalsSettled(ticket, rounds, intents) &&
    reviewAllowsClose(
      ticket,
      game.id,
      owners.map((owner) => ({ ...owner, status: '' })),
      rounds,
      integratedChanges,
    );
  if (!allowed) return c.json({ allowed: false });
  if (!deps.registry.reviewProofRequired) throw new HttpError(503, 'review_proof_lookup_unavailable');
  try {
    const proofRequired = await deps.registry.reviewProofRequired(daemon.repo, ticket);
    return proofRequired ? c.json({ allowed: false, proofRequired: true }) : c.json({ allowed: true });
  } catch {
    throw new HttpError(503, 'review_proof_lookup_unavailable');
  }
});
