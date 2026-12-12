import type { Principal, ResourceAdminContexts, ResourceContexts } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { inArray } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { sessionDisplayName } from '../auth/principal.js';
import { gameAccesses } from '../games/access-batch.js';
import { canReadActivityGame, isCurrentGameEditor } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { gameMedia } from '../games/media.js';
import { isReviewAdmin } from '../games/review-admin.js';
import type { ProviderReading } from './providers.js';
import { resourceAssets } from './resource-assets.js';
import { resourceTaskDetails } from './resource-images.js';
import { resourceCodingSources, resourceMeters } from './resource-meters.js';
import { readResourceWork, resourceGames } from './resource-work.js';

type Viewer = { principal: Extract<Principal, { kind: 'user' }>; headers: Headers };

function workGames(work: Array<{ gameId: string }>, games: Map<string, GameRow>): GameRow[] {
  return [...new Set(work.map(({ gameId }) => gameId))].flatMap((id) => {
    const game = games.get(id);
    return game ? [game] : [];
  });
}

async function imagesFor(deps: AppDeps, games: GameRow[], viewer: Viewer): Promise<Map<string, string>> {
  const media = await gameMedia(
    deps,
    games.map(({ id }) => id),
    viewer,
  );
  return new Map(
    [...media].flatMap(([id, value]) => {
      const thumbnail = value.coverImage?.sources.webp[0]?.path ?? value.coverUrl;
      return thumbnail ? [[id, thumbnail]] : [];
    }),
  );
}

function resourceData(deps: AppDeps, readings: ProviderReading[], now: Date) {
  const { accountingWindow, falCalls, minerals, gas } = resourceMeters(readings, now, deps.config.resetZoneDefault);
  const fal = readings.find(({ id }) => id === 'fal');
  const gasSpend =
    fal && gas.basis !== 'unknown' && fal.spentMicroUsd !== null && fal.capMicroUsd !== null && fal.capMicroUsd > 0
      ? { usedMicroUsd: fal.spentMicroUsd, limitMicroUsd: fal.capMicroUsd }
      : undefined;
  const gasLedger =
    falCalls && gasSpend ? { calls: falCalls, limitUsd: gasSpend.limitMicroUsd / 1_000_000 } : undefined;
  return {
    meters: { minerals, gas },
    gasSpend,
    gasLedger,
    ...readResourceWork(deps.db, accountingWindow, now, gasLedger),
  };
}

export async function memberResources(
  deps: AppDeps,
  viewer: Viewer,
  readings: ProviderReading[],
  now: Date,
  games: GameRow[],
): Promise<ResourceContexts> {
  const { meters, attribution, work, share } = resourceData(deps, readings, now);
  const gameIds = new Set(games.map(({ id }) => id));
  const visibleWork = work.filter(({ gameId }) => gameIds.has(gameId));
  const taskDetails = resourceTaskDetails(deps.db, deps.config.appOrigin, visibleWork);
  const images = await imagesFor(deps, games, viewer);
  const activityGames = new Set(
    games.filter((game) => canReadActivityGame(deps, game, viewer.principal)).map(({ id }) => id),
  );
  return {
    meters,
    attribution,
    games: resourceGames(games, visibleWork, images, taskDetails, share).map((game) => ({
      ...game,
      canReadActivity: activityGames.has(game.id),
    })),
  };
}

export async function adminResources(
  deps: AppDeps,
  viewer: Viewer,
  readings: ProviderReading[],
  now: Date,
): Promise<ResourceAdminContexts> {
  const { meters, attribution, work, share, gasSpend, gasLedger } = resourceData(deps, readings, now);
  const games = new Map(
    deps.db
      .select()
      .from(schema.games)
      .all()
      .map((game) => [game.id, game]),
  );
  const gamesWithWork = workGames(work, games);
  const { principal } = viewer;
  // Budget access covers all games. Job plans and review media still require job read access.
  const reviewAdmin = isReviewAdmin(deps, principal);
  const access = reviewAdmin ? undefined : gameAccesses(deps.db, principal.userId);
  const readableGameIds = new Set(
    gamesWithWork
      .filter((game) => reviewAdmin || isCurrentGameEditor(deps, game, principal, access))
      .map(({ id }) => id),
  );
  const taskDetails = resourceTaskDetails(
    deps.db,
    deps.config.appOrigin,
    work.filter(({ gameId }) => readableGameIds.has(gameId)),
  );
  const images = await imagesFor(deps, gamesWithWork, viewer);
  const displayWork = work.map((item) => (readableGameIds.has(item.gameId) ? item : { ...item, title: 'Build job' }));
  const byPlayer = new Map<string, typeof work>();
  for (const item of displayWork) {
    const group = byPlayer.get(item.creatorId) ?? [];
    group.push(item);
    byPlayer.set(item.creatorId, group);
  }
  const users = deps.db
    .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
    .from(schema.user)
    .where(inArray(schema.user.id, [...byPlayer.keys()]))
    .all();
  const names = new Map(users.map(({ id, name, email }) => [id, sessionDisplayName(name, email)]));
  const players = [...byPlayer]
    .map(([id, rows]) => ({
      id,
      name: names.get(id) ?? 'Player',
      games: resourceGames(workGames(rows, games), rows, images, taskDetails, share),
      ...share(rows),
    }))
    .sort(
      (a, b) =>
        (b.mineralsPercent ?? 0) - (a.mineralsPercent ?? 0) ||
        (b.gasPercent ?? 0) - (a.gasPercent ?? 0) ||
        a.name.localeCompare(b.name),
    );
  const jobs = new Map(
    displayWork.map(({ id, title, gameId, creatorId }) => [
      id,
      { title, context: [games.get(gameId)?.title, names.get(creatorId)].filter(Boolean).join(' · ') },
    ]),
  );
  return {
    meters,
    attribution,
    players,
    assets: gasLedger ? resourceAssets(gasLedger.calls, gasLedger.limitUsd, jobs) : [],
    codingSources: resourceCodingSources(readings, now),
    gasSpend,
  };
}
