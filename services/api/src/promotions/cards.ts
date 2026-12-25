import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { cdnTargetFromEnv, publishCardFiles } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { blobPath, buildDir, isComplete } from '@ogm/games-host/layout';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { mayUseCdn } from '../builds/cdn-games.js';
import { ensureSocialImage } from '../builds/display-images.js';
import { buildControls } from '../game-controls/controls.js';
import { gameMedia, gameMediaBuilds, type GameMedia } from '../games/media.js';
import { storeCard, storedCards, type PublishedCard } from '../games/published-card.js';

/** Stands for the games host in a card that is being made, so that the addresses of its files can be found again. */
const FOLDER = 'https://build.invalid';
const LOCAL = /https:\/\/build\.invalid\/[^"]+/gu;

/** Builds from before #4136 have no picture for link previews. Made once per folder: this runs every minute. */
const madeSocial = new Map<string, Promise<string | undefined>>();
function olderBuildSocialImage(folder: string, gamesRoot: string): Promise<string | undefined> {
  let made = madeSocial.get(folder);
  if (!made) madeSocial.set(folder, (made = ensureSocialImage(folder, gamesRoot)));
  return made;
}

/** Keep only card pictures, their smaller sizes, the trailer and card text when the game's build stays off the CDN. */
function cardOnlyMedia(media: GameMedia): GameMedia {
  const { logoUrl, logoInArt, logoImage, coverUrl, coverImage, trailerUrl, tagline, tags, choices, slotImages } = media;
  const { socialImageUrl } = media;
  return {
    ...(logoUrl ? { logoUrl } : {}),
    ...(logoInArt !== undefined ? { logoInArt } : {}),
    ...(logoImage ? { logoImage } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(coverImage ? { coverImage } : {}),
    ...(socialImageUrl ? { socialImageUrl } : {}),
    ...(slotImages?.tile ? { slotImages: { tile: slotImages.tile } } : {}),
    ...(trailerUrl ? { trailerUrl } : {}),
    ...(tagline ? { tagline } : {}),
    ...(tags ? { tags } : {}),
    ...(choices ? { choices } : {}),
  };
}

/**
 * Studio: the card of one build for prod (#3723), read with the code that the studio's own list uses. Its pictures and
 * trailer go to the games Worker. The stored one comes back while nothing changed: a build's smaller pictures are ready
 * only minutes after the build. Undefined for a game whose files may not leave this host, without the Worker's
 * storage, or when a file cannot be read or uploaded.
 */
export async function cardOf(deps: AppDeps, gameId: string, buildId: string): Promise<PublishedCard | undefined> {
  if (!mayUseCdn(deps.db, gameId, 'card')) return undefined;
  const target = deps.assetCdn ?? cdnTargetFromEnv('api');
  if (!target) return undefined;
  try {
    const { gamesRoot } = deps.config;
    const folder = buildDir(gamesRoot, gameId, buildId);
    const asFolder = { ...deps, config: { ...deps.config, gamesOrigin: FOLDER } };
    const build = { gameId, buildId, draftBuildId: buildId };
    const raw = (await gameMedia(asFolder, [gameId], undefined, undefined, [build])).get(gameId) ?? {};
    if (raw.coverUrl && !raw.socialImageUrl) {
      const social = await olderBuildSocialImage(folder, gamesRoot);
      if (social) raw.socialImageUrl = `${FOLDER}/g/${gameId}/${buildId}/${social}`;
    }
    const selected = mayUseCdn(deps.db, gameId, 'build') ? raw : cardOnlyMedia(raw);
    const text = JSON.stringify(selected);
    const source = createHash('sha256').update(text).digest('hex');
    const stored = storedCards(deps.db, [gameId]).get(gameId);
    if (stored?.buildId === buildId && stored.source === source) return stored;
    const urls = [...new Set(text.match(LOCAL))];
    const files = urls.map((url) => {
      // `a/<sha256>.<ext>` is shared by all builds; the rest is `g/<game>/<build>/<path in the build>`.
      const path = decodeURIComponent(new URL(url).pathname).slice(1);
      return path.startsWith('a/') ? blobPath(gamesRoot, path.slice(2)) : join(folder, ...path.split('/').slice(3));
    });
    const keys = await publishCardFiles(target, folder, files);
    const media = text.replace(LOCAL, (url) => `card/${keys[urls.indexOf(url)]!}`);
    return { buildId, source, media, controls: await buildControls(folder) };
  } catch (error) {
    deps.log({ event: 'published_card_failed', gameId, buildId, reason: (error as Error).message });
    return undefined;
  }
}

/** Studio: store the card of every game that players see, of the build that the studio's list shows. */
export async function storePublishedCards(deps: AppDeps): Promise<void> {
  const { games } = schema;
  const shown = deps.db
    .select()
    .from(games)
    .where(
      and(
        isNull(games.delistedAt),
        eq(games.test, false),
        or(isNotNull(games.publishedReleaseId), eq(games.releaseState, 'coming_soon')),
      ),
    )
    .all();
  for (const { id, releaseState } of shown) {
    const buildId =
      releaseState === 'coming_soon' ? gameMediaBuilds(deps, [id])[0]?.buildId : currentPublishedBuild(deps, id);
    if (!buildId || !(await isComplete(buildDir(deps.config.gamesRoot, id, buildId)))) continue;
    const card = await cardOf(deps, id, buildId);
    if (card) storeCard(deps.db, id, card);
  }
}

/** Studio: now and every minute. */
export function startPublishedCards(deps: AppDeps, intervalMs = 60_000): { stop: () => void } {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void storePublishedCards(deps)
      .catch((error: unknown) => deps.log({ event: 'published_cards_failed', reason: (error as Error).message }))
      .finally(() => {
        running = false;
      });
  };
  run();
  const timer = setInterval(run, intervalMs);
  return { stop: () => clearInterval(timer) };
}
