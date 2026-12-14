import { dismissalDeadline } from './dismissal-deadline.js';
import { homedir } from 'node:os';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { AiurClient } from '@ogm/aiur-client';
import { isRegisteredDaemon } from '@ogm/builder';
import { schema, type Db, type Sqlite } from '@ogm/db';
import { FidelityPhase, ReviewTrack, phaseEffort, type Notification } from '@ogm/contracts';
import { aiurReworkDelivery } from './aiur-delivery.js';
import { recordReconcileHeartbeat } from './heartbeat.js';
import { dispatchRework } from './rework.js';
import { advanceChanged } from './advance-changed.js';
import { advanceApproval } from './approval.js';
import { listTracks, reviewCheckout } from './tracks.js';
import { phaseOwner, otherPhaseInProgress } from './owners.js';
import { reviewDaemonForGame } from './daemon.js';
import type { ReviewIssues } from './issues.js';
import { inspectReviewOwners } from './monitor.js';
import { syncCommandVerdicts } from './command-verdicts.js';
import { queueReviewReminders } from './reminders.js';
import { stopReview } from './kill.js';
import { settlePublishedChanges } from './published-changed.js';
import { settlePreviewChanges } from './preview-changed.js';
import { dispatchPublishedPrototypeVerdict } from './publish-verdict.js';
import { grantedLiveWorkspace } from '../previews/live-workspace.js';
import { isQaGame, isQaReviewTicket } from '../qa/state.js';
import { markReviewAnswered } from './answer-guard.js';
import { latestRoundForTicket, type ReviewRound } from './store.js';
import { inboxDismissals, inboxMessageKey, settleInbox } from '../commands/dismissals.js';

const OWNER_INSPECTION_INTERVAL_MS = 30_000;

function isLiveRound(round: { id: string; media: string }): boolean {
  try {
    const media: unknown = JSON.parse(round.media);
    return (
      Array.isArray(media) &&
      media.some((item: { kind?: string; ref?: string }) => item.kind === 'build' && item.ref === `live-${round.id}`)
    );
  } catch {
    return false;
  }
}

function liveTrackSnapshot(db: Db, round: { id: string; media: string }): ReviewTrack | undefined {
  if (!isLiveRound(round)) return undefined;
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `review:track:${round.id}`))
    .get();
  return row ? ReviewTrack.parse(JSON.parse(row.value)) : undefined;
}

export function createReviewSync(deps: {
  db: Db;
  clientForGame: (gameId: string) => Promise<AiurClient>;
  issues: ReviewIssues;
  log: (line: Record<string, unknown>) => void;
  now?: () => number;
  sqlite?: Sqlite;
  settlePreviewDismissal?: (gameId: string, ticket: string, buildId: string, at: string) => Promise<void>;
  publishReminder?: (notification: Notification) => Promise<void>;
  backgroundDeliveries?: boolean;
  clientForInboxSource?: (source: string) => Promise<AiurClient>;
}) {
  const now = deps.now ?? Date.now;
  let delivering: Promise<void> | undefined;
  let lastOwnerInspection: number | undefined;
  const lastAttempt = new Map<string, number>();
  const verdictFailures = new Map<string, number>();
  const shouldAttempt = (key: string) => {
    if (!deps.backgroundDeliveries) return true;
    const last = lastAttempt.get(key);
    if (last !== undefined && now() - last < 60_000) return false;
    lastAttempt.set(key, now());
    return true;
  };
  const deliveryFor = (client: AiurClient, gameId: string, roundId: string, verdictAt: string) => {
    const delivery = aiurReworkDelivery(client, roundId, verdictAt);
    return {
      ...delivery,
      async rework(ticket: string, reason: string, round: ReviewRound) {
        if (isQaReviewTicket(ticket) && isQaGame(deps.db, gameId)) {
          return delivery.rework(ticket, reason, round);
        }
        const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
        if (!game?.githubOwner || !game.githubRepo) throw new Error('review_game_not_configured');
        if (await deps.issues.held(`${game.githubOwner}/${game.githubRepo}`, ticket))
          throw new Error('review_ticket_held');
        return delivery.rework(ticket, reason, round);
      },
    };
  };
  return async () => {
    recordReconcileHeartbeat(deps.db, now());
    const deliver = async () => {
      for (const [key, at] of lastAttempt) if (now() - at >= 60_000) lastAttempt.delete(key);
      let attempted = 0;
      const dismissals = deps.db
        .select({ dismissal: schema.reviewDismissals, round: schema.reviewRounds })
        .from(schema.reviewDismissals)
        .innerJoin(schema.reviewRounds, eq(schema.reviewDismissals.roundId, schema.reviewRounds.id))
        .where(isNull(schema.reviewDismissals.deliveredAt))
        .all();
      for (const { dismissal, round } of dismissals) {
        if (!Number.isFinite(Date.parse(dismissal.dismissedAt)) || now() < dismissalDeadline(dismissal.dismissedAt))
          continue;
        if (deps.backgroundDeliveries && attempted >= 10) break;
        if (!shouldAttempt(`round:${round.id}`)) continue;
        attempted++;
        try {
          const client = await deps.clientForGame(round.gameId);
          const tickets: string[] =
            round.track === 'prototype-publish' ? JSON.parse(round.sourceTickets) : [round.ticket];
          if (!tickets.length) tickets.push(round.ticket);
          for (const ticket of tickets) {
            const receipt = await client.message(
              ticket,
              `Review round ${round.id} was dismissed by the creator. Verdict: dismissed.`,
              `review-dismissed:${round.id}:${ticket}`,
              AbortSignal.timeout(15000),
            );
            if (receipt.warning) throw new Error('message_unconfirmed');
          }
          deps.db.transaction((tx) => {
            const updated = tx
              .update(schema.reviewDismissals)
              .set({ deliveredAt: new Date(now()).toISOString() })
              .where(
                and(
                  eq(schema.reviewDismissals.roundId, dismissal.roundId),
                  isNull(schema.reviewDismissals.deliveredAt),
                ),
              )
              .run();
            if (
              updated.changes &&
              round.track !== 'prototype-publish' &&
              latestRoundForTicket(tx, round.gameId, round.ticket)?.id === round.id
            )
              markReviewAnswered(tx, round.gameId, round.ticket);
          });
        } catch (error) {
          deps.log({ event: 'review_dismissal_delivery_error', roundId: round.id, error: (error as Error).name });
        }
      }
      const previewDismissals = deps.db
        .select()
        .from(schema.previewDismissals)
        .where(isNull(schema.previewDismissals.deliveredAt))
        .all();
      for (const dismissal of previewDismissals) {
        if (!Number.isFinite(Date.parse(dismissal.dismissedAt)) || now() < dismissalDeadline(dismissal.dismissedAt))
          continue;
        if (deps.backgroundDeliveries && attempted >= 10) break;
        if (!shouldAttempt(`preview:${dismissal.buildId}`)) continue;
        attempted++;
        try {
          const client = await deps.clientForGame(dismissal.gameId);
          const receipt = await client.message(
            dismissal.ticket,
            `Preview ${dismissal.buildId} was dismissed by the creator. Verdict: dismissed.`,
            `preview-dismissed:${dismissal.buildId}`,
            AbortSignal.timeout(15000),
          );
          if (receipt.warning) throw new Error('message_unconfirmed');
          const at = new Date(now()).toISOString();
          if (deps.settlePreviewDismissal)
            await deps.settlePreviewDismissal(dismissal.gameId, dismissal.ticket, dismissal.buildId, at);
          else
            deps.db
              .update(schema.previewDismissals)
              .set({ deliveredAt: at })
              .where(eq(schema.previewDismissals.buildId, dismissal.buildId))
              .run();
        } catch (error) {
          deps.log({
            event: 'preview_dismissal_delivery_error',
            buildId: dismissal.buildId,
            error: (error as Error).name,
          });
        }
      }
      const olderFeedback = deps.db
        .select({ feedback: schema.olderReviewFeedback, round: schema.reviewRounds })
        .from(schema.olderReviewFeedback)
        .innerJoin(schema.reviewRounds, eq(schema.olderReviewFeedback.roundId, schema.reviewRounds.id))
        .where(isNull(schema.olderReviewFeedback.deliveredAt))
        .all();
      for (const { feedback, round } of olderFeedback) {
        if (deps.backgroundDeliveries && attempted >= 10) break;
        if (!shouldAttempt(`feedback:${round.id}`)) continue;
        attempted++;
        try {
          const client = await deps.clientForGame(round.gameId);
          const tickets: string[] =
            round.track === 'prototype-publish' ? JSON.parse(round.sourceTickets) : [round.ticket];
          if (!tickets.length) tickets.push(round.ticket);
          for (const ticket of tickets) {
            const receipt = await client.message(
              ticket,
              `Feedback on older review round ${round.id}: ${feedback.verdict}.${feedback.notes ? `\n${feedback.notes}` : ''}${feedback.reReview === null ? '' : `\nRe-review: ${feedback.reReview ? 'requested' : 'not requested'}.`}\nThe newer round remains in control of the workflow.`,
              `older-review-feedback:${round.id}:${ticket}`,
              AbortSignal.timeout(15000),
            );
            if (receipt.warning) throw new Error('message_unconfirmed');
          }
          deps.db
            .update(schema.olderReviewFeedback)
            .set({ deliveredAt: new Date(now()).toISOString() })
            .where(
              and(eq(schema.olderReviewFeedback.roundId, round.id), isNull(schema.olderReviewFeedback.deliveredAt)),
            )
            .run();
        } catch (error) {
          deps.log({ event: 'older_review_feedback_delivery_error', roundId: round.id, error: (error as Error).name });
        }
      }
      for (const record of inboxDismissals(deps.db)) {
        if (record.deliveredAt || now() < dismissalDeadline(record.dismissedAt)) continue;
        if (deps.backgroundDeliveries && attempted >= 10) break;
        if (!shouldAttempt(`inbox:${record.id}`)) continue;
        attempted++;
        try {
          const client = record.source.startsWith('game:')
            ? await deps.clientForGame(record.source.slice(5))
            : await deps.clientForInboxSource?.(record.source);
          if (!client) throw new Error('inbox_daemon_unavailable');
          for (const command of record.commands) {
            const receipt = await client.message(
              command.ticket,
              `The creator dismissed review question ${command.id}. Verdict: dismissed.`,
              inboxMessageKey(record, command),
              AbortSignal.timeout(15000),
            );
            if (receipt.warning) throw new Error('message_unconfirmed');
          }
          settleInbox(deps.db, record, new Date(now()).toISOString());
        } catch (error) {
          deps.log({ event: 'inbox_dismissal_delivery_error', id: record.id, error: (error as Error).name });
        }
      }
    };
    if (deps.backgroundDeliveries) {
      if (!delivering) {
        delivering = deliver()
          .catch((error: unknown) => {
            deps.log({ event: 'review_delivery_error', error: (error as Error).name });
          })
          .finally(() => {
            delivering = undefined;
          });
      }
    } else {
      await deliver();
    }
    await syncCommandVerdicts(deps.db, deps.clientForGame, () => new Date(now()).toISOString(), deps.log, {
      failures: verdictFailures,
      now,
    });
    if (deps.sqlite) {
      for (const notification of queueReviewReminders(deps.db, deps.sqlite, now())) {
        void deps.publishReminder?.(notification).catch((error: unknown) => {
          deps.log({ event: 'review_reminder_stream_error', error: (error as Error).name });
        });
      }
    }
    const rounds = deps.db
      .select()
      .from(schema.reviewRounds)
      .where(
        or(
          and(
            eq(schema.reviewRounds.verdict, 'needs_work'),
            or(
              isNull(schema.reviewRounds.consumedByRun),
              and(
                sql`${schema.reviewRounds.changedPerNotesSha} IS NOT NULL`,
                sql`NOT EXISTS (SELECT 1 FROM app_meta WHERE key = 'review:changed-close:' || ${schema.reviewRounds.id} AND value = ${schema.reviewRounds.changedPerNotesSha})`,
              ),
            ),
          ),
          and(
            or(eq(schema.reviewRounds.verdict, 'approved'), eq(schema.reviewRounds.verdict, 'kill')),
            sql`NOT EXISTS (SELECT 1 FROM review_dispatch_intents i WHERE i.round_id = ${schema.reviewRounds.id} AND i.state = 'consumed')`,
          ),
        ),
      )
      .all();
    for (const round of rounds) {
      try {
        const client = await deps.clientForGame(round.gameId);
        if (round.track === 'prototype-publish') {
          await dispatchPublishedPrototypeVerdict(
            deps.db,
            round,
            deliveryFor(client, round.gameId, round.id, round.verdictAt ?? new Date(now()).toISOString()),
            () => new Date(now()).toISOString(),
          );
          continue;
        }
        if (round.verdict === 'needs_work' && round.changedPerNotesSha) {
          const game = deps.db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
          const daemon = reviewDaemonForGame(deps.db, round.gameId);
          if (!game?.slug || !game.githubOwner || !game.githubRepo || game.githubPath == null)
            throw new Error('review_game_not_configured');
          const stored = deps.db
            .select()
            .from(schema.appMeta)
            .where(eq(schema.appMeta.key, `review:track:${round.id}`))
            .get();
          let track = stored ? ReviewTrack.parse(JSON.parse(stored.value)) : undefined;
          if (!track) {
            const checkout =
              (daemon && (await reviewCheckout(daemon.checkoutPath, round.ticket, daemon.repo).catch(() => null))) ??
              (isLiveRound(round)
                ? await grantedLiveWorkspace(
                    `${game.githubOwner}/${game.githubRepo}`.toLowerCase(),
                    round.ticket,
                    game.slug,
                  )
                : null);
            if (!checkout) throw new Error('review_game_not_configured');
            track = (await listTracks(checkout, game.githubPath, round.sha)).find(
              (candidate) => candidate.id === round.track,
            );
          }
          if (!track) throw new Error('review_track_not_found');
          await advanceChanged({
            db: deps.db,
            round,
            track,
            repo: `${game.githubOwner}/${game.githubRepo}`,
            issues: deps.issues,
            delivery: deliveryFor(client, round.gameId, `${round.id}:changed`, round.verdictAt!),
          });
        } else if (round.verdict === 'needs_work') {
          if (otherPhaseInProgress(deps.db, round)) continue;
          const shared = deps.db
            .select()
            .from(schema.reviewPhaseOwners)
            .where(eq(schema.reviewPhaseOwners.gameId, round.gameId))
            .all()
            .some((owner) => owner.ticket === round.ticket && owner.track !== round.track && owner.sourceRoundId);
          const intent = deps.db
            .select()
            .from(schema.reviewDispatchIntents)
            .where(eq(schema.reviewDispatchIntents.roundId, round.id))
            .get();
          if (shared && intent?.state !== 'delivered' && intent?.state !== 'consumed') {
            const game = deps.db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
            const daemon = reviewDaemonForGame(deps.db, round.gameId);
            if (!game?.slug || game.githubPath == null || !game.githubOwner || !game.githubRepo)
              throw new Error('review_game_not_configured');
            const snapshot = liveTrackSnapshot(deps.db, round);
            const checkout = snapshot
              ? null
              : isLiveRound(round)
                ? await grantedLiveWorkspace(
                    `${game.githubOwner}/${game.githubRepo}`.toLowerCase(),
                    round.ticket,
                    game.slug,
                  )
                : daemon && (await reviewCheckout(daemon.checkoutPath, round.ticket, daemon.repo));
            if (!snapshot && !checkout) throw new Error('review_game_not_configured');
            const track =
              snapshot ??
              (await listTracks(checkout!, game.githubPath, round.sha)).find((item) => item.id === round.track);
            const index = track?.phases.findIndex((phase) => phase.id === round.phase) ?? -1;
            if (!track || index < 0) throw new Error('review_track_not_found');
            const phase = track.phases[index]!;
            const parsed = FidelityPhase.safeParse(phase.id);
            const rung = parsed.success ? parsed.data : (FidelityPhase.options[index] ?? 'polish');
            if (!rung) throw new Error('review_phase_rung_unknown');
            if (await deps.issues.held(`${game.githubOwner}/${game.githubRepo}`, round.ticket))
              throw new Error('review_ticket_held');
            await deps.issues.setFidelity(
              `${game.githubOwner}/${game.githubRepo}`,
              round.ticket,
              rung,
              phaseEffort(phase, index),
            );
          }
          const delivery = deliveryFor(client, round.gameId, round.id, round.verdictAt!);
          await dispatchRework(deps.db, round, delivery, () => new Date(now()).toISOString());
        } else {
          const game = deps.db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
          const daemon = reviewDaemonForGame(deps.db, round.gameId);
          if (!game?.slug || !game.githubOwner || !game.githubRepo || game.githubPath == null)
            throw new Error('review_game_not_configured');
          const gamePath = game.githubPath;
          const snapshot = liveTrackSnapshot(deps.db, round);
          const checkout = isLiveRound(round)
            ? await grantedLiveWorkspace(
                `${game.githubOwner}/${game.githubRepo}`.toLowerCase(),
                round.ticket,
                game.slug,
              )
            : daemon && (await reviewCheckout(daemon.checkoutPath, round.ticket, daemon.repo));
          if (!checkout && !snapshot) throw new Error('review_game_not_configured');
          const tracks = checkout ? await listTracks(checkout, game.githubPath, round.sha) : [];
          // A live workspace may be missing or behind the daemon checkout. Include both before acting on a
          // shared ticket, even when the periodic owner inspection was deferred.
          const currentCheckouts = new Set(checkout ? [checkout] : []);
          if (isLiveRound(round) && daemon) {
            try {
              currentCheckouts.add(
                await reviewCheckout(daemon.checkoutPath, round.ticket, daemon.repo, {
                  managedFleet: !isRegisteredDaemon(homedir(), daemon),
                }),
              );
            } catch (error) {
              // A verified live workspace or saved track can be used when the fleet has no ticket checkout.
              // Do not hide inaccessible or invalid existing checkouts: they may contain other ticket owners.
              if (!(error instanceof Error) || error.message !== 'review_checkout_missing') throw error;
            }
          }
          const currentTracks = (
            await Promise.all([...currentCheckouts].map((current) => listTracks(current, gamePath)))
          ).flat();
          for (const candidate of [...tracks, ...currentTracks]) {
            const first = candidate.phases[0];
            if (first) phaseOwner(deps.db, round.gameId, candidate, first.id);
          }
          const track = snapshot ?? tracks.find((candidate) => candidate.id === round.track);
          if (!track) throw new Error('review_track_not_found');
          if (round.verdict === 'kill') {
            await stopReview(
              deps.db,
              round,
              track,
              `${game.githubOwner}/${game.githubRepo}`,
              deps.issues,
              new Date(now()).toISOString(),
            );
          } else
            await advanceApproval({
              db: deps.db,
              round,
              track,
              repo: `${game.githubOwner}/${game.githubRepo}`,
              issues: deps.issues,
              enqueueLegacy: (ticket) => client.enqueueTodo([ticket]),
              delivery: deliveryFor(client, round.gameId, round.id, round.verdictAt!),
              now: () => new Date(now()).toISOString(),
            });
        }
      } catch (error) {
        deps.log({ event: 'review_round_sync_error', roundId: round.id, error: (error as Error).name });
      }
    }
    const publishedChanges = deps.db
      .select()
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.track, 'prototype-publish'),
          eq(schema.reviewRounds.verdict, 'needs_work'),
          eq(schema.reviewRounds.reReview, false),
          isNull(schema.reviewRounds.changedPerNotesSha),
        ),
      )
      .all();
    for (const round of publishedChanges) {
      try {
        const game = deps.db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
        if (game?.githubOwner && game.githubRepo)
          await settlePublishedChanges(deps.db, round, `${game.githubOwner}/${game.githubRepo}`, deps.issues);
      } catch (error) {
        deps.log({ event: 'review_round_sync_error', roundId: round.id, error: (error as Error).name });
      }
    }
    try {
      await settlePreviewChanges(deps.db, deps.issues);
    } catch (error) {
      deps.log({ event: 'preview_change_sync_error', error: (error as Error).name });
    }
    const inspectionAt = now();
    if (
      lastOwnerInspection === undefined ||
      inspectionAt < lastOwnerInspection ||
      inspectionAt - lastOwnerInspection >= OWNER_INSPECTION_INTERVAL_MS
    ) {
      lastOwnerInspection = inspectionAt;
      await inspectReviewOwners({
        db: deps.db,
        clientForGame: deps.clientForGame,
        log: deps.log,
        now: () => new Date(now()).toISOString(),
      });
    }
    recordReconcileHeartbeat(deps.db, now());
  };
}
