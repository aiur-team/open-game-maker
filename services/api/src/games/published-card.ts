import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

import { cdnTargetFromEnv, publishCardFiles, type CdnTarget } from '@ogm/asset-cdn';
import { schema, type Db } from '@ogm/db';
import { blobPath, buildDir, isComplete } from '@ogm/games-host/layout';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { buildControls, type GameControls } from '../game-controls/controls.js';
import { playTokenSecret, signCardPass } from '../play-tokens/token.js';
import { restrictedAssets } from './listing.js';
import { gameMedia, type GameMedia } from './media.js';

/**
 * What production shows of a game (#3723): it has no build folders. The studio reads the card of each game's visible
 * build with the code it always uses, puts the pictures on the games Worker, and keeps the result in the database.
 */
export const PublishedCard = z.object({
  buildId: z.string(),
  /** The card as JSON. `card/<sha256>.<ext>` stands for the address of a file. */
  media: z.string(),
  controls: z.custom<GameControls>((value) => typeof value === 'object').optional(),
  /** The build holds packs that nobody may hand out, so its pictures are only for people who may see the game. */
  restricted: z.boolean(),
});
export type PublishedCard = z.infer<typeof PublishedCard>;

const KEY = 'published-card:';
/** An address that exists nowhere, in place of the games host's: it marks the files that a card names. */
const FOLDER = 'https://build.invalid';
const LOCAL = /https:\/\/build\.invalid\/[^"]+/gu;
const NAMED = /"card\/([0-9a-f]{64}\.[a-z0-9]{1,8})"/gu;

/** An address that `productionMedia` made. */
export const isStoredCardUrl = (url: string) => /^https?:\/\/[^/]+\/card\/[A-Za-z0-9_-]+\/[0-9a-f]{64}\./u.test(url);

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

/** Production: the cards as `gameMedia` answers them in the studio. Without a viewer, only what anybody may see. */
export function productionMedia(deps: AppDeps, gameIds: string[], viewer: boolean): Map<string, GameMedia> {
  const secret = playTokenSecret(deps);
  const now = Math.floor(Date.now() / 1000);
  return new Map(
    [...storedCards(deps.db, gameIds)].map(([gameId, { media, restricted }]) => {
      const pictures = secret && (viewer || !restricted) ? signCardPass(secret, gameId, now) : undefined;
      const root = `${deps.config.gamesOrigin.replace(/\/$/u, '')}/card/${gameId}`;
      if (pictures)
        return [gameId, JSON.parse(media.replace(NAMED, (_all, name) => `"${root}/${name}?t=${pictures}"`))];
      const { tagline, tags, choices } = JSON.parse(media) as GameMedia;
      return [gameId, { ...(tagline ? { tagline } : {}), ...(tags ? { tags } : {}), ...(choices ? { choices } : {}) }];
    }),
  );
}

async function makeCard(deps: AppDeps, target: CdnTarget, gameId: string, buildId: string): Promise<PublishedCard> {
  const { gamesRoot } = deps.config;
  const root = buildDir(gamesRoot, gameId, buildId);
  const asFolder = { ...deps, config: { ...deps.config, gamesOrigin: FOLDER } };
  const media = await gameMedia(asFolder, [gameId], undefined, undefined, [{ gameId, buildId, draftBuildId: buildId }]);
  const text = JSON.stringify(media.get(gameId) ?? {});
  const urls = [...new Set(text.match(LOCAL))];
  const files = await Promise.all(
    urls.map(async (url) => {
      const path = decodeURIComponent(new URL(url).pathname).slice(1);
      // `a/<sha256>.<ext>` is shared by all builds; the rest is `g/<game>/<build>/<path in the build>`.
      const file = path.startsWith('a/') ? blobPath(gamesRoot, path.slice(2)) : join(root, ...path.split('/').slice(3));
      return { bytes: await readFile(file), extension: extname(path).slice(1) };
    }),
  );
  const names = new Map((await publishCardFiles(target, root, files)).map((name, index) => [urls[index]!, name]));
  const controls = await buildControls(root);
  return {
    buildId,
    media: text.replace(LOCAL, (url) => `card/${names.get(url)!}`),
    ...(controls ? { controls } : {}),
    restricted: restrictedAssets(root, 'anonymous').length > 0,
  };
}

/** Studio: the card of one build, stored or made now. Undefined while the games Worker's storage is not set up. */
export async function cardOf(deps: AppDeps, gameId: string, buildId: string): Promise<PublishedCard | undefined> {
  const stored = storedCards(deps.db, [gameId]).get(gameId);
  if (stored?.buildId === buildId) return stored;
  const target = deps.assetCdn ?? cdnTargetFromEnv('api');
  return target && makeCard(deps, target, gameId, buildId);
}

/** Studio: a card for every game that players see, made again when another build shows. */
export async function storePublishedCards(deps: AppDeps, target: CdnTarget): Promise<void> {
  const shown = deps.sqlite
    .prepare<[], { gameId: string; buildId: string }>(
      `SELECT g.id AS gameId, coalesce(r.build_id, b.latest_build_id) AS buildId FROM games g
       LEFT JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
       LEFT JOIN branches b ON b.game_id = g.id AND b.name = 'main'
       WHERE g.delisted_at IS NULL AND g.test = 0 AND (r.id IS NOT NULL OR g.release_state = 'coming_soon')
         AND coalesce(r.build_id, b.latest_build_id) IS NOT NULL`,
    )
    .all();
  const stored = storedCards(
    deps.db,
    shown.map(({ gameId }) => gameId),
  );
  for (const { gameId, buildId } of shown) {
    if (stored.get(gameId)?.buildId === buildId) continue;
    try {
      // A build that is not finished yet has no card. The next pass looks again.
      if (!(await isComplete(buildDir(deps.config.gamesRoot, gameId, buildId)))) continue;
      storeCard(deps.db, gameId, await makeCard(deps, target, gameId, buildId));
    } catch (error) {
      deps.log({ event: 'published_card_failed', gameId, buildId, reason: (error as Error).name });
    }
  }
}

/** Studio: now and every minute, once the games Worker's storage is set up. */
export function startPublishedCards(deps: AppDeps, intervalMs = 60_000): { stop: () => void } {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const target = deps.assetCdn ?? cdnTargetFromEnv('api');
      if (target) await storePublishedCards(deps, target);
    } catch (error) {
      deps.log({ event: 'published_cards_failed', reason: (error as Error).name });
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  return { stop: () => clearInterval(timer) };
}
