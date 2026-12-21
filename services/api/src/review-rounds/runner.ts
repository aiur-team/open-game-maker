import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { AiurClient } from '@ogm/aiur-client';
import { schema, type Db, type Sqlite } from '@ogm/db';
import { FidelityPhase, ReviewTrack, phaseEffort, type Notification } from '@ogm/contracts';
import { aiurReworkDelivery } from './aiur-delivery.js';
import { recordReconcileHeartbeat } from './heartbeat.js';
import { dispatchRework } from './rework.js';
import { advanceChanged } from './advance-changed.js';
import { advanceApproval } from './approval.js';
import { listTracks, reviewCheckout } from './tracks.js';
import { otherPhaseInProgress } from './owners.js';
import { reviewDaemonForGame } from './daemon.js';
import type { ReviewIssues } from './issues.js';
import { periodicOwnerInspection } from './owner-inspection.js';
import { syncCommandVerdicts } from './command-verdicts.js';
import { createVerdictReads } from './verdict-reads.js';
import { claimTrackOwners, isLiveRound, liveTrackSnapshot } from './live-tracks.js';
import { queueReviewReminders } from './reminders.js';
import { createReminderPermissions } from './reminder-permissions.js';
import { stopReview } from './kill.js';
import { settlePublishedChanges } from './published-changed.js';
import { settlePreviewChanges } from './preview-changed.js';
import { dispatchPublishedPrototypeVerdict } from './publish-verdict.js';
import { grantedLiveWorkspace } from '../previews/live-workspace.js';
import { isQaGame, isQaReviewTicket } from '../qa/state.js';
import { type ReviewRound } from './store.js';
import { createPendingDeliveries } from './pending-deliveries.js';
import { enqueuePromotion } from './promotion-store.js';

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
  mayDeliver?: (source: string, ticket: string) => Promise<boolean>;
  mayRemind?: (source: string, ticket: string) => Promise<boolean>;
  sourceMatches?: (source: string, repo: string, daemon: string) => boolean | Promise<boolean>;
  // Runs creator-edit promotions (#3326) in the background, so a long publish never holds up the sync.
  promotions?: () => Promise<void>;
}) {
  const now = deps.now ?? Date.now;
  let delivering: Promise<void> | undefined;
  let promoting: Promise<void> | undefined;
  const inspectOwners = periodicOwnerInspection(now);
  const verdictReads = createVerdictReads(deps.clientForGame, now);
  const deliver = createPendingDeliveries(deps, now);
  const reminderPermissions = createReminderPermissions(deps.db, now, deps.mayRemind);
  const deliveryFor = (client: AiurClient, gameId: string, roundId: string, verdictAt: string) => {
    const delivery = aiurReworkDelivery(client, roundId, verdictAt);
    return {
      ...delivery,
      async rework(ticket: string, reason: string, round: ReviewRound) {
        if (deps.mayDeliver && !(await deps.mayDeliver(`game:${gameId}`, ticket)))
          throw new Error('review_ticket_closed');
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
    await syncCommandVerdicts(deps.db, verdictReads(), () => new Date(now()).toISOString(), deps.log);
    if (deps.sqlite) {
      const allowed = await reminderPermissions();
      for (const notification of queueReviewReminders(
        deps.db,
        deps.sqlite,
        now(),
        (gameId, ticket) => !deps.mayRemind || allowed.has(JSON.stringify([gameId, ticket])),
      )) {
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
        if (deps.mayDeliver && !(await deps.mayDeliver(`game:${round.gameId}`, round.ticket))) continue;
        enqueuePromotion(deps.db, round, new Date(now()).toISOString());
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
          await claimTrackOwners(deps.db, round, daemon, checkout, game.githubPath, tracks);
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
    if (deps.promotions && !promoting)
      promoting = deps
        .promotions()
        .catch((error: unknown) => deps.log({ event: 'promotion_error', error: (error as Error).name }))
        .finally(() => {
          promoting = undefined;
        });
    await inspectOwners({
      db: deps.db,
      clientForGame: deps.clientForGame,
      log: deps.log,
      now: () => new Date(now()).toISOString(),
    });
    recordReconcileHeartbeat(deps.db, now());
  };
}
