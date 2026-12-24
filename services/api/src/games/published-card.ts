import { schema, type Db } from '@ogm/db';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import type { GameControls } from '../game-controls/controls.js';
import { playTokenSecret, signCardPass } from '../play-tokens/token.js';
import type { GameMedia } from './media.js';

/** What prod shows of a game (#3723). It has no build folders, so the studio makes this (promotions/cards.ts). */
export const PublishedCard = z.object({
  buildId: z.string(),
  /** A hash of what the studio showed when it made the card. */
  source: z.string(),
  /** A `GameMedia` as JSON, with `card/<sha256>.<ext>` in place of each file's address. */
  media: z.string(),
  controls: z.custom<GameControls>((value) => typeof value === 'object').optional(),
});
export type PublishedCard = z.infer<typeof PublishedCard>;

const KEY = 'published-card:';
const NAMED = /"card\/([0-9a-f]{64}\.[a-z0-9]{1,12})"/gu;

/** An address that `publishedMedia` made: it leads to the games Worker and carries its own pass. */
export const isCardUrl = (url: string) => /^https?:\/\/[^/]+\/card\/[0-9a-f]{64}\./u.test(url);

export const cardAddress = (origin: string, secret: string, file: string) =>
  `${origin.replace(/\/$/u, '')}/card/${file}?t=${signCardPass(secret, file)}`;

/** The files that a stored card names: the games Worker has them all. */
export const cardFiles = (card: PublishedCard): Set<string> =>
  new Set([...card.media.matchAll(NAMED)].map(([, file]) => file!));

export function storeCard(db: Db, gameId: string, card: PublishedCard): void {
  const value = JSON.stringify(card);
  db.insert(schema.appMeta)
    .values({ key: `${KEY}${gameId}`, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

export function storedCards(db: Db, gameIds: string[]): Map<string, PublishedCard> {
  const keys = gameIds.map((id) => `${KEY}${id}`);
  const rows = keys.length ? db.select().from(schema.appMeta).where(inArray(schema.appMeta.key, keys)).all() : [];
  return new Map(rows.map(({ key, value }) => [key.slice(KEY.length), JSON.parse(value) as PublishedCard]));
}

/** Prod: what `gameMedia` answers in the studio. Its caller has checked that the user may see these games. */
export function publishedMedia(deps: AppDeps, gameIds: string[]): Map<string, GameMedia> {
  const secret = playTokenSecret(deps);
  if (!secret) return new Map();
  const address = (_all: string, file: string) => `"${cardAddress(deps.config.gamesOrigin, secret, file)}"`;
  return new Map(
    [...storedCards(deps.db, gameIds)].map(([gameId, { media }]) => [
      gameId,
      JSON.parse(media.replace(NAMED, address)) as GameMedia,
    ]),
  );
}
