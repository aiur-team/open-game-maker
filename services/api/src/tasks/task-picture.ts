import type { BlobHash } from '@ogm/blob-store';
import type { GameCommand } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

/**
 * The picture that stands for a task, by one order (issue 3758): what the creator chose, then what an open request
 * shows, then the newest its agent took. A later request or choice replaces a choice; a newer screenshot does not.
 */
export type DecidedPicture = { hash: BlobHash; at: string; from: 'chosen' | 'request' };
/** A choice with the question it answered, and that question's round if it has one. */
type Kept = { hash: BlobHash; at: string; decision: string; round?: string };
type RoundItem = { kind?: unknown; ref?: unknown; role?: unknown } | null;

/* Enough to go back to when a later one is gone. */
const MOST_KEPT = 5;
const HASH = /^sha256:[0-9a-f]{64}$/u;
const keyOf = (gameId: string, ticket: string) => `task-picture:${gameId}:${ticket}`;
const time = (at: string) => Date.parse(at) || 0;

/** The first still of a round that the blob route serves: a gameplay round shows its pictures only with a build. */
export function roundStill({ media, category }: { media: string; category: string }): BlobHash | undefined {
  const items = JSON.parse(media) as RoundItem[];
  if (category === 'gameplay' && !items.some((item) => item?.kind === 'build')) return undefined;
  const refs = items.flatMap((item) => (item?.kind === 'still' && item.role !== 'target' ? [item.ref] : []));
  return refs.find((ref): ref is BlobHash => typeof ref === 'string' && HASH.test(ref));
}

/** The Command with the pictures its options show in the app: aiur's own decision names the options only. */
export function withPictures(command: GameCommand, shown: GameCommand | undefined): GameCommand {
  const options = command.options.map((option) => {
    const media = option.media ?? shown?.options.find(({ id }) => id === option.id)?.media;
    return media ? { ...option, media } : option;
  });
  return { ...command, options };
}

/** Keeps the picture of the option the creator chose: the answer's ledger has only its name. One without is no change. */
export function keepChosenPicture(
  db: Db,
  { gameId, command, optionId, at }: { gameId: string; command: GameCommand; optionId?: string; at: string },
): void {
  const media = command.options.find(({ id }) => id === optionId)?.media;
  const url = media && media.kind !== 'audio' && (media.poster ?? (media.kind === 'video' ? undefined : media.url));
  const hex = (url || undefined)?.match(/\/blobs\/sha256\/([0-9a-f]{64})(?:[?#]|$)/u)?.[1];
  if (!hex || !command.ticket) return;
  const key = keyOf(gameId, command.ticket);
  const { decision_id: decision, review_round_id: round } = command;
  const choice: Kept = { hash: `sha256:${hex}`, at, decision, ...(round && { round }) };
  const earlier = keptChoices(db, key).filter((kept) => kept.decision !== decision);
  const value = JSON.stringify([choice, ...earlier].slice(0, MOST_KEPT));
  db.insert(schema.appMeta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

const keptChoices = (db: Db, key: string) => {
  const row = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
  return row ? (JSON.parse(row.value) as Kept[]) : [];
};

/** What the creator chose for the task and what waits for them, the one to show first. */
export function decidedPictures(db: Db, gameId: string, ticket: string): DecidedPicture[] {
  const kept = keptChoices(db, keyOf(gameId, ticket));
  const { reviewRounds, reviewDismissals, reviewTaskRetirements } = schema;
  const rounds = db
    .select({
      id: reviewRounds.id,
      decisionIds: reviewRounds.decisionIds,
      media: reviewRounds.media,
      category: reviewRounds.category,
      postedAt: reviewRounds.postedAt,
      verdict: reviewRounds.verdict,
      verdictAt: reviewRounds.verdictAt,
      dismissed: reviewDismissals.roundId,
      retired: reviewTaskRetirements.id,
    })
    .from(reviewRounds)
    .leftJoin(reviewDismissals, eq(reviewDismissals.roundId, reviewRounds.id))
    .leftJoin(
      reviewTaskRetirements,
      and(
        eq(reviewTaskRetirements.gameId, reviewRounds.gameId),
        eq(reviewTaskRetirements.kind, 'round'),
        eq(reviewTaskRetirements.itemId, reviewRounds.id),
        isNull(reviewTaskRetirements.restoredAt),
      ),
    )
    .where(
      and(
        eq(reviewRounds.gameId, gameId),
        eq(reviewRounds.ticket, ticket),
        ne(reviewRounds.track, 'prototype-publish'),
      ),
    )
    .orderBy(desc(sql`julianday(${reviewRounds.postedAt})`))
    .all();
  const pictures: DecidedPicture[] = kept.map(({ hash, at }) => ({ hash, at, from: 'chosen' }));
  for (const [index, round] of rounds.entries()) {
    const hash = roundStill(round);
    if (!hash) continue;
    /* A choice made in this round stands for it: the option the creator took, not the round's first picture. */
    const isAnswered = kept.some(
      (choice) => choice.round === round.id || (JSON.parse(round.decisionIds) as string[]).includes(choice.decision),
    );
    if (round.verdict === 'approved' && !isAnswered)
      pictures.push({ hash, at: round.verdictAt ?? round.postedAt, from: 'chosen' });
    /* Only the newest round still asks: a later one has taken the place of those before it. */
    if (!index && !round.verdict && !round.dismissed && !round.retired)
      pictures.push({ hash, at: round.postedAt, from: 'request' });
  }
  return pictures.sort((a, b) => time(b.at) - time(a.at));
}

/** Whether it still exists, and is no clip. */
export const isPicture = async (store: AppDeps['blobStore'], hash: BlobHash) =>
  Boolean((await store.head(hash).catch(() => null))?.mime.startsWith('image/'));

/** The first of them that still exists as a picture. */
export async function decidedPicture(
  deps: Pick<AppDeps, 'db' | 'blobStore'>,
  gameId: string,
  ticket: string,
): Promise<DecidedPicture | undefined> {
  for (const picture of decidedPictures(deps.db, gameId, ticket))
    if (await isPicture(deps.blobStore, picture.hash)) return picture;
  return undefined;
}
