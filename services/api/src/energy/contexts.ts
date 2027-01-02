import type { Principal, ResourceAdminContexts, ResourceContexts } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { inArray } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { sessionDisplayName } from '../auth/principal.js';
import { weekWindow } from '../budget/week.js';
import { gameAccesses } from '../games/access-batch.js';
import { isCurrentGameEditor } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { gameMedia } from '../games/media.js';
import { isReviewAdmin } from '../games/review-admin.js';
import type { ProviderReading } from './providers.js';
import { resourceAssets } from './resource-assets.js';
import { resourceTaskImages } from './resource-images.js';
import { readResourceWork, resourceGames, type GasLedger, type Work } from './resource-work.js';

type Viewer = { principal: Extract<Principal, { kind: 'user' }>; headers: Headers };

function workGames(work: Work[], games: Map<string, GameRow>): GameRow[] {
  return [...new Set(work.map(({ gameId }) => gameId))].flatMap((id) => {
    const game = games.get(id);
    return game ? [game] : [];
  });
}

async function coverImages(deps: AppDeps, games: GameRow[], viewer: Viewer): Promise<Map<string, string>> {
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

// fal's ledger is the only Gas source with per-call bookings; an unknown or stale reading attributes nothing.
function gasLedger(readings: ProviderReading[]): GasLedger | undefined {
  const fal = readings.find(({ id }) => id === 'fal');
  if (!fal?.falCalls || fal.stale || fal.basis === 'unknown' || !fal.capMicroUsd) return undefined;
  return { calls: fal.falCalls, limitUsd: fal.capMicroUsd / 1_000_000 };
}

function resourceWork(deps: AppDeps, readings: ProviderReading[], now: Date) {
  const ledger = gasLedger(readings);
  return { ledger, ...readResourceWork(deps.db, weekWindow(now, deps.config.resetZoneDefault), now, ledger) };
}

/** Resources from game select (#3050): each game the viewer edits, with its share of this period and its tasks. */
export async function memberResources(
  deps: AppDeps,
  viewer: Viewer,
  readings: ProviderReading[],
  now: Date,
  games: GameRow[],
): Promise<ResourceContexts> {
  const { period, work, share } = resourceWork(deps, readings, now);
  const gameIds = new Set(games.map(({ id }) => id));
  const visible = work.filter(({ gameId }) => gameIds.has(gameId));
  const taskImages = await resourceTaskImages(deps, deps.config.appOrigin, visible);
  const images = await coverImages(deps, games, viewer);
  const list = resourceGames(games, visible, images, taskImages, share);
  // Games with this period's usage first; the rest keep the games list order.
  const used = (game: (typeof list)[number]) => (game.mineralsPercent ?? 0) + (game.gasPercent ?? 0);
  return { period, games: list.sort((a, b) => used(b) - used(a)) };
}

/** Resources from admin (#3050): every player's share with their games, and fal's asset uses by kind. */
export async function adminResources(
  deps: AppDeps,
  viewer: Viewer,
  readings: ProviderReading[],
  now: Date,
): Promise<ResourceAdminContexts> {
  const { period, work, share, ledger } = resourceWork(deps, readings, now);
  const games = new Map(
    deps.db
      .select()
      .from(schema.games)
      .all()
      .map((game) => [game.id, game]),
  );
  const gamesWithWork = workGames(work, games);
  const { principal } = viewer;
  // Budget access covers usage totals in every game. Task titles and stills still need job read access.
  const reviewAdmin = isReviewAdmin(deps, principal);
  const access = reviewAdmin ? undefined : gameAccesses(deps.db, principal.userId);
  const readable = new Set(
    gamesWithWork
      .filter((game) => reviewAdmin || isCurrentGameEditor(deps, game, principal, access))
      .map(({ id }) => id),
  );
  const taskImages = await resourceTaskImages(
    deps,
    deps.config.appOrigin,
    work.filter(({ gameId }) => readable.has(gameId)),
  );
  const images = await coverImages(deps, gamesWithWork, viewer);
  const shown = work.map((item) =>
    readable.has(item.gameId) ? item : { ...item, title: 'Build job', detail: undefined },
  );
  const byPlayer = new Map<string, Work[]>();
  for (const item of shown) byPlayer.set(item.creatorId, [...(byPlayer.get(item.creatorId) ?? []), item]);
  const users = byPlayer.size
    ? deps.db
        .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
        .from(schema.user)
        .where(inArray(schema.user.id, [...byPlayer.keys()]))
        .all()
    : [];
  const names = new Map(users.map(({ id, name, email }) => [id, sessionDisplayName(name, email)]));
  const players = [...byPlayer]
    .map(([id, rows]) => ({
      id,
      name: names.get(id) ?? 'Player',
      games: resourceGames(workGames(rows, games), rows, images, taskImages, share),
      ...share(rows),
    }))
    .sort(
      (a, b) =>
        (b.mineralsPercent ?? 0) - (a.mineralsPercent ?? 0) ||
        (b.gasPercent ?? 0) - (a.gasPercent ?? 0) ||
        a.name.localeCompare(b.name),
    );
  const jobs = new Map(
    shown.map(({ id, title, gameId, creatorId }) => [
      id,
      { title, context: [games.get(gameId)?.title, names.get(creatorId)].filter(Boolean).join(' · ') },
    ]),
  );
  return { period, players, assets: ledger ? resourceAssets(ledger.calls, ledger.limitUsd, jobs) : [] };
}
