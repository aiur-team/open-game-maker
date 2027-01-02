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
type Kept = { hash: BlobHash; at: string };
type RoundItem = { kind?: unknown; ref?: unknown; role?: unknown } | null;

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
  const value = JSON.stringify({ hash: `sha256:${hex}`, at } satisfies Kept);
  db.insert(schema.appMeta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

/** What the creator chose for the task and what waits for them, the one to show first. */
export function decidedPictures(db: Db, gameId: string, ticket: string): DecidedPicture[] {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyOf(gameId, ticket)))
    .get();
  const kept = row && (JSON.parse(row.value) as Kept);
  const { reviewRounds, reviewDismissals, reviewTaskRetirements } = schema;
  const rounds = db
    .select({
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
  const pictures: DecidedPicture[] = kept ? [{ ...kept, from: 'chosen' }] : [];
  for (const [index, round] of rounds.entries()) {
    const hash = roundStill(round);
    if (!hash) continue;
    /* A round the choice was made in says nothing new: the chosen option's own picture stands for it. */
    if (round.verdict === 'approved' && !(kept && time(round.postedAt) <= time(kept.at)))
      pictures.push({ hash, at: round.verdictAt ?? round.postedAt, from: 'chosen' });
    /* Only the newest round still asks: a later one has taken the place of those before it. */
    if (!index && !round.verdict && !round.dismissed && !round.retired)
      pictures.push({ hash, at: round.postedAt, from: 'request' });
  }
  return pictures.sort((a, b) => time(b.at) - time(a.at));
}

/** The first of them that still exists as a picture. */
export async function decidedPicture(
  deps: Pick<AppDeps, 'db' | 'blobStore'>,
  gameId: string,
  ticket: string,
): Promise<DecidedPicture | undefined> {
  for (const picture of decidedPictures(deps.db, gameId, ticket))
    if ((await deps.blobStore.head(picture.hash).catch(() => null))?.mime.startsWith('image/')) return picture;
  return undefined;
}
