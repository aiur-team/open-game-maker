import { and, eq, gte, like, sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import type { ReviewRound } from './store.js';

// A thumbs-up on a creator-edit round promotes it (#3326): merge, CDN publish (#3307), prod promotion (#3321). One
// record per game ticket in app_meta, so a second approval or a replayed sync finds the first and starts nothing.

/** `drafted`: in the game its maker opens, which has no players: a first build, or an edit of a private game. */
export type PromotionStep = 'queued' | 'merging' | 'publishing' | 'promoting' | 'live' | 'drafted' | 'failed';
export type Promotion = {
  /** A new game's first build (first-build.ts); without a kind it is an approved edit. */
  kind?: 'first-build';
  jobId?: string;
  roundId: string;
  gameId: string;
  ticket: string;
  sha: string;
  step: PromotionStep;
  createdAt: string;
  stepAt: string;
  pr?: number;
  mergeSha?: string;
  mergedAt?: string;
  retryAt?: string;
  /** While its publish runs: the live build that this edit was compared with, '' for none (release-requirements.ts). */
  overBuild?: string;
  version?: string;
  failedStep?: PromotionStep;
  error?: string;
  repairTicket?: number;
  /** What keeps it waiting, since when, and that the operator has heard of it (#5324). */
  waitsFor?: 'somebody' | 'unknown';
  waitsSince?: string;
  saidWaiting?: true;
};

const PREFIX = 'creator-promotion:';
const key = (gameId: string, ticket: string) => `${PREFIX}${gameId}:${ticket}`;

export const isCreatorEditRound = (round: Pick<ReviewRound, 'track' | 'ticket'>) =>
  round.track === `creator-edit-${round.ticket}`;

/** Queue the promotion of an approved creator-edit round; true only for the call that queued it. */
export function enqueuePromotion(db: Db, round: ReviewRound, at: string): boolean {
  if (round.verdict !== 'approved' || !isCreatorEditRound(round)) return false;
  const value: Promotion = {
    roundId: round.id,
    gameId: round.gameId,
    ticket: round.ticket,
    sha: round.sha,
    step: 'queued',
    createdAt: at,
    stepAt: at,
  };
  return addPromotion(db, value);
}

export function addPromotion(db: Db, value: Promotion): boolean {
  return (
    db
      .insert(schema.appMeta)
      .values({ key: key(value.gameId, value.ticket), value: JSON.stringify(value) })
      .onConflictDoNothing()
      .run().changes === 1
  );
}

export function dropPromotion(db: Db, { gameId, ticket }: Promotion): void {
  db.delete(schema.appMeta)
    .where(eq(schema.appMeta.key, key(gameId, ticket)))
    .run();
}

// Approvals older than this are never queued: the first run on a host must not promote every edit approved before it.
const APPROVAL_WINDOW_MS = 2 * 60 * 60_000;

/** Queue every recently approved creator-edit round that has no promotion yet. */
export function enqueueApproved(db: Db, now: number): void {
  const since = new Date(now - APPROVAL_WINDOW_MS).toISOString();
  const rounds = db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.verdict, 'approved'),
        sql`${schema.reviewRounds.track} = 'creator-edit-' || ${schema.reviewRounds.ticket}`,
        gte(schema.reviewRounds.verdictAt, since),
      ),
    )
    .all();
  for (const round of rounds) enqueuePromotion(db, round, new Date(now).toISOString());
}

export function readPromotion(db: Db, gameId: string, ticket: string): Promotion | undefined {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, key(gameId, ticket)))
    .get();
  return row ? (JSON.parse(row.value) as Promotion) : undefined;
}

export function writePromotion(db: Db, promotion: Promotion): void {
  db.update(schema.appMeta)
    .set({ value: JSON.stringify(promotion) })
    .where(eq(schema.appMeta.key, key(promotion.gameId, promotion.ticket)))
    .run();
}

/** The `error` of a promotion whose request the creator stopped: there is nothing to repair. */
export const STOPPED = 'stopped';

/** The `error` of an edit that was released, and then the game went back to a version without it. */
export const TAKEN_BACK = 'taken_back';
/** Nobody has to repair these, and trying again changes nothing. */
const FINAL: readonly (string | undefined)[] = [STOPPED, TAKEN_BACK];

const allPromotions = (db: Db): Promotion[] =>
  db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, `${PREFIX}%`))
    .all()
    .map((row) => JSON.parse(row.value) as Promotion);

const SHOWN_LIVE_MS = 60 * 60_000;

/**
 * The newest change from the editor's chat that was sent on its way to players (#4981): while it goes, for an hour once
 * they have it, and for as long as it could not get there. Undefined when there is none to speak of.
 */
export function newestChange(db: Db, gameId: string, now: number): Promotion | undefined {
  const newest = allPromotions(db)
    .filter((row) => row.gameId === gameId && !row.kind && row.jobId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!newest || newest.error === STOPPED) return undefined;
  const ended = ['live', 'drafted'].includes(newest.step) || newest.error === TAKEN_BACK;
  return ended && now - Date.parse(newest.stepAt) > SHOWN_LIVE_MS ? undefined : newest;
}

/** Promotions still moving, and failed ones whose repair ticket is not filed yet. */
export function openPromotions(db: Db): Promotion[] {
  return allPromotions(db).filter(
    (row) =>
      row.step !== 'live' &&
      row.step !== 'drafted' &&
      !(row.step === 'failed' && (row.repairTicket || FINAL.includes(row.error))),
  );
}

/** Whether it waits for people who play the game, or for somebody to say that nobody does. */
export const isWaiting = ({ step, waitsFor }: Promotion) =>
  waitsFor !== undefined && (step === 'publishing' || step === 'promoting');

/** The approved edit that this build was made from, until players have it, also when its promotion failed. */
export function approvedEdit(db: Db, gameId: string, buildId: string): Promotion | undefined {
  const sha = db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get()?.gitSha;
  return allPromotions(db).find(
    (row) => row.gameId === gameId && row.mergeSha === sha && !row.kind && row.step !== 'live',
  );
}

/** The approved edit of this commit whose `gm publish` runs now, and not one that somebody runs by hand later. */
export const runningEdit = (db: Db, gameId: string, mergeSha: string): Promotion | undefined =>
  allPromotions(db).find(
    (row) => row.gameId === gameId && row.mergeSha === mergeSha && row.step === 'publishing' && !row.retryAt,
  );

/** The build of the game's live version, '' for none. */
export const liveBuildId = (db: Db, gameId: string): string =>
  db
    .select({ buildId: schema.releases.buildId })
    .from(schema.games)
    .innerJoin(schema.releases, eq(schema.releases.id, schema.games.publishedReleaseId))
    .where(eq(schema.games.id, gameId))
    .get()?.buildId ?? '';

/** Changes of the chat whose record says that they stopped after their merge. */
export const stoppedChanges = (db: Db): Promotion[] =>
  allPromotions(db).filter(
    ({ step, kind, jobId, mergeSha, error }) =>
      step === 'failed' && !kind && jobId !== undefined && mergeSha !== undefined && error !== STOPPED,
  );

/** An edit whose promotion stopped goes on where it stopped (#4981); false when there is nothing to go on with. */
export function retryPromotion(db: Db, gameId: string, ticket: string, at: string): boolean {
  const row = readPromotion(db, gameId, ticket);
  if (!row || row.kind || row.step !== 'failed' || !row.failedStep || FINAL.includes(row.error)) return false;
  /* Its repair ticket stays open and hears of it if this fails too. */
  const again = {
    step: row.failedStep,
    stepAt: at,
    failedStep: undefined,
    error: undefined,
    retryAt: undefined,
    overBuild: undefined,
  };
  writePromotion(db, { ...row, ...again, repairTicket: undefined });
  return true;
}

// Reasons the card has words for. Others can hold text of GitHub or of an error.
const REASONS = new Set([
  ...['no_pr', 'pr_closed', 'pr_lacks_approved_commit', 'merge_timeout', 'publish_failed', 'cdn_not_verified'],
  ...['promote_failed', STOPPED, TAKEN_BACK],
]);

/** What the review card shows. A first build goes to no player, so its card says nothing about going live. */
export function promotionStatus(promotion: Promotion | undefined) {
  return promotion && !promotion.kind
    ? {
        step: promotion.step,
        ...(promotion.version ? { version: promotion.version } : {}),
        ...(['live', 'drafted'].includes(promotion.step) ? { liveAt: promotion.stepAt } : {}),
        ...(promotion.failedStep ? { failedStep: promotion.failedStep } : {}),
        ...(promotion.step === 'failed'
          ? {
              reason: REASONS.has(promotion.error ?? '') ? promotion.error : 'other',
              mayRetry: !FINAL.includes(promotion.error),
            }
          : {}),
        ...(isWaiting(promotion) ? { waitsFor: promotion.waitsFor } : {}),
      }
    : undefined;
}
