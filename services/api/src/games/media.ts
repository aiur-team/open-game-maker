import { access, open } from 'node:fs/promises';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { ImageSlots, uiLibraryPathSchema, type SlotId, type ViewportId } from '@ogm/contracts';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';
import type { DisplayImage } from '../builds/display-images.js';
import type { gameLogoMedia } from '../new-game/logos.js';
import { hasDeclaredUiLibrary } from '../builds/ui-library.js';
import { findGrantableBuild } from '../artifacts/authorized-grant.js';
import { canAccessDraft, issueGrant } from '../artifacts/grants.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import type { Principal } from '@ogm/contracts';
import { completeBuildTrailerFile } from './main-trailer.js';

const exists = async (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

const MAX_LEGACY_MANIFEST_BYTES = 1024 * 1024;

type GameMedia = {
  logoUrl?: string;
  logoInArt?: boolean;
  loadingUrls?: { portrait?: string; landscape: string };
  loadingImages?: { portrait?: DisplayImage; landscape: DisplayImage };
  loadingMusicUrl?: string;
  uiLibrary?: string;
  uiLibraryBuildId?: string;
  choices?: { genre: string[] };
  tagline?: string;
  tags?: string[];
  coverUrl?: string;
  trailerUrl?: string;
  coverImage?: DisplayImage;
  logoImage?: DisplayImage;
  slotImages?: Partial<Record<SlotId, Partial<Record<ViewportId, DisplayImage>>>>;
};

export function withWizardLogo(media: GameMedia | undefined, logo: Awaited<ReturnType<typeof gameLogoMedia>>) {
  if (!logo.logoUrl) return { ...media, ...logo };
  const result = { ...media, ...logo, logoImage: undefined };
  if (!media?.logoInArt) return result;
  // The shell can layer the wizard's logo only on title-free backgrounds. Keep the original build intact.
  const slotImages = { ...media.slotImages };
  delete slotImages.tile;
  delete slotImages.loading;
  return {
    ...result,
    logoInArt: false,
    coverUrl: undefined,
    coverImage: undefined,
    loadingUrls: undefined,
    loadingImages: undefined,
    slotImages,
  };
}

async function readDisplayFile(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const file = await open(path, 'r');
    try {
      const size = (await file.stat()).size;
      if (size > MAX_LEGACY_MANIFEST_BYTES) return undefined;
      const buffer = Buffer.alloc(size + 1);
      let length = 0;
      while (length < buffer.length) {
        const result = await file.read(buffer, length, buffer.length - length, length);
        if (result.bytesRead === 0) break;
        length += result.bytesRead;
      }
      if (length > size) return undefined;
      const value: unknown = JSON.parse(buffer.subarray(0, length).toString('utf8'));
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

async function manifestMedia(
  directory: string,
  includeUiLibrary: boolean,
): Promise<{
  logo?: string;
  logoInArt?: boolean;
  genres?: string[];
  description?: string;
  tags?: string[];
  images?: Record<string, DisplayImage>;
  slotImages?: unknown;
  sharedUrls?: Record<string, string>;
  pending?: boolean;
  loading?: { portrait?: string; landscape: string };
  loadingMusic?: string;
  uiLibrary?: string;
}> {
  try {
    const sidecar = await readDisplayFile(join(directory, '.ogm-display.json'));
    const source =
      !sidecar ||
      sidecar.description === undefined ||
      sidecar.tags === undefined ||
      sidecar.loadingMusic === undefined ||
      sidecar.logoInArt === undefined
        ? await readDisplayFile(join(directory, 'manifest.json'))
        : undefined;
    const manifest = { ...source, ...sidecar } as {
      logo?: unknown;
      logoInArt?: unknown;
      genres?: unknown;
      description?: unknown;
      tags?: unknown;
      images?: Record<string, DisplayImage>;
      slotImages?: unknown;
      sharedUrls?: Record<string, string>;
      loading?: unknown;
      loadingMusic?: unknown;
      uiLibrary?: unknown;
    };
    const logo = manifest.logo;
    const { genres, description, tags } = manifest;
    const names = (value: unknown, max: number): value is string[] =>
      Array.isArray(value) &&
      value.length <= max &&
      value.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 32);
    const loading = manifest.loading as Record<string, unknown> | null | undefined;
    const validLoading = async (path: unknown): Promise<boolean> =>
      typeof path === 'string' &&
      /^media\/[a-zA-Z0-9_-]+\.(png|webp|avif)$/u.test(path) &&
      (await exists(join(directory, path)));
    const portrait = loading?.portrait;
    const landscape = loading?.landscape;
    const loadingValid = (portrait === undefined || (await validLoading(portrait))) && (await validLoading(landscape));
    const loadingMusic = manifest.loadingMusic;
    const loadingMusicValid =
      typeof loadingMusic === 'string' &&
      /^media\/[a-zA-Z0-9_-]+\.mp3$/u.test(loadingMusic) &&
      (await exists(join(directory, loadingMusic)));
    const uiLibrary = uiLibraryPathSchema.safeParse(manifest.uiLibrary);
    const uiLibraryValid =
      includeUiLibrary && uiLibrary.success && (await hasDeclaredUiLibrary(directory, uiLibrary.data));
    const images =
      sidecar?.pending === true
        ? undefined
        : manifest.images && typeof manifest.images === 'object'
          ? manifest.images
          : undefined;
    return {
      ...(sidecar?.pending === true ? { pending: true } : {}),
      ...(loadingValid
        ? { loading: { ...(portrait ? { portrait: portrait as string } : {}), landscape: landscape as string } }
        : {}),
      ...(typeof manifest.logoInArt === 'boolean' ? { logoInArt: manifest.logoInArt } : {}),
      ...(loadingMusicValid ? { loadingMusic } : {}),
      ...(uiLibraryValid ? { uiLibrary: uiLibrary.data } : {}),
      ...(typeof logo === 'string' &&
      /^media\/[a-zA-Z0-9_-]+\.(png|webp|svg)$/u.test(logo) &&
      (await exists(join(directory, logo)))
        ? { logo }
        : {}),
      ...(images ? { images } : {}),
      ...(manifest.slotImages && typeof manifest.slotImages === 'object' ? { slotImages: manifest.slotImages } : {}),
      ...(sidecar?.sharedUrls && typeof sidecar.sharedUrls === 'object'
        ? { sharedUrls: sidecar.sharedUrls as Record<string, string> }
        : {}),
      ...(names(genres, 4) ? { genres } : {}),
      ...(typeof description === 'string' && description.length > 0 && description.length <= 160
        ? { description }
        : {}),
      ...(names(tags, 8) ? { tags } : {}),
    };
  } catch {
    return {};
  }
}

/** Resolve the build used for public card media alongside the current main draft. */
export function gameMediaBuilds(deps: AppDeps, gameIds: string[]) {
  if (!gameIds.length) return [];
  return deps.db
    .select({
      gameId: schema.branches.gameId,
      draftBuildId: schema.branches.latestBuildId,
      buildId: sql<
        string | null
      >`CASE WHEN ${schema.games.visibility} = 'listed' AND ${schema.games.publishedReleaseId} IS NOT NULL THEN ${schema.releases.buildId}
        WHEN ${schema.games.visibility} = 'listed' THEN (
          SELECT legacy.id FROM builds AS legacy
          WHERE legacy.game_id = ${schema.games.id} AND legacy.branch_id = ${schema.branches.id}
            AND legacy.status = 'tested' AND legacy.artifact = 'present'
            AND NOT EXISTS (SELECT 1 FROM publish_checks AS checked WHERE checked.build_id = legacy.id)
          ORDER BY legacy.created_at DESC, legacy.rowid DESC LIMIT 1
        )
        ELSE ${schema.branches.latestBuildId} END`,
    })
    .from(schema.branches)
    .innerJoin(schema.games, eq(schema.games.id, schema.branches.gameId))
    .leftJoin(schema.releases, eq(schema.releases.id, schema.games.publishedReleaseId))
    .where(and(inArray(schema.branches.gameId, gameIds), eq(schema.branches.name, 'main')))
    .all();
}

/** Media belongs to the current main build; display variants have their own content address. */
export async function gameMedia(
  deps: AppDeps,
  gameIds: string[],
  viewer?: {
    principal: Extract<Principal, { kind: 'user' }>;
    headers: Headers;
  },
  operatorHeaders?: Headers,
): Promise<Map<string, GameMedia>> {
  if (!gameIds.length) return new Map();
  const branches = gameMediaBuilds(deps, gameIds);
  const entries: Array<readonly [string, GameMedia]> = [];
  for (let index = 0; index < branches.length; index += 8) {
    entries.push(
      ...(await Promise.all(
        branches.slice(index, index + 8).map(async ({ gameId, buildId: visibleBuildId, draftBuildId }) => {
          const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
          const releaseBuildId = currentPublishedBuild(deps, gameId);
          const owner = !!viewer && !!game && canAccessDraft(deps, game, viewer.principal);
          const buildId = viewer ? (owner ? draftBuildId : releaseBuildId) : visibleBuildId;
          if (!buildId) return [gameId, {}] as const;
          let directory: string;
          try {
            directory = buildDir(deps.config.gamesRoot, gameId, buildId);
          } catch {
            return [gameId, {}] as const;
          }
          if (!(await isComplete(directory))) return [gameId, {}] as const;
          const [cover, trailer, manifest] = await Promise.all([
            exists(join(directory, 'media/thumbnail.png')),
            completeBuildTrailerFile(directory),
            manifestMedia(directory, owner),
          ]);
          const origin = viewer ? '/api/v1/artifacts/media' : deps.config.gamesOrigin.replace(/\/$/, '');
          let grant: string | undefined;
          if (operatorHeaders) {
            try {
              grant = await issueGrant(deps, gameId, buildId, `qa-cards:${gameId}`, operatorHeaders, 'operator');
            } catch {
              return [gameId, {}] as const;
            }
          }
          const prefix = viewer
            ? `${origin}/d/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`
            : grant
              ? `${origin}/d/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/${grant}/`
              : `${origin}/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
          const base = `${prefix}media`;
          const assetUrl = (path: string) =>
            path.startsWith('/a/')
              ? grant || viewer
                ? `${prefix}a/${path.slice(3)}`
                : `${origin}${path}`
              : `${prefix}${path}`;
          const image = (key: string | undefined): DisplayImage | undefined => {
            if (manifest.pending) return undefined;
            const value = key && manifest.images?.[key];
            if (
              !value ||
              !Number.isSafeInteger(value.width) ||
              !Number.isSafeInteger(value.height) ||
              value.width <= 0 ||
              value.height <= 0 ||
              !value.sources
            )
              return undefined;
            const sources = value.sources;
            for (const format of ['avif', 'webp', 'png'] as const) {
              if (
                !Array.isArray(sources[format]) ||
                !sources[format].length ||
                !sources[format].every(
                  (entry) =>
                    entry !== null &&
                    typeof entry === 'object' &&
                    Number.isSafeInteger(entry.width) &&
                    entry.width > 0 &&
                    typeof entry.path === 'string' &&
                    new RegExp(`^(?:/a/|media/ogm-variants/)[a-f0-9]{64}\\.${format}$`, 'u').test(entry.path),
                )
              )
                return undefined;
            }
            return {
              ...value,
              sources: Object.fromEntries(
                (['avif', 'webp', 'png'] as const).map((format) => [
                  format,
                  sources[format].map((entry) => ({
                    ...entry,
                    path: assetUrl(entry.path),
                  })),
                ]),
              ) as DisplayImage['sources'],
            };
          };
          const coverImage = image('media/thumbnail.png');
          const logoImage = image(manifest.logo);
          const loadingPortrait = image(manifest.loading?.portrait);
          const loadingLandscape = image(manifest.loading?.landscape);
          const loadingLandscapeUrl = manifest.loading?.landscape
            ? assetUrl(manifest.sharedUrls?.[manifest.loading.landscape] ?? manifest.loading.landscape)
            : undefined;
          const loadingPortraitUrl = manifest.loading?.portrait
            ? assetUrl(manifest.sharedUrls?.[manifest.loading.portrait] ?? manifest.loading.portrait)
            : loadingLandscapeUrl;
          const slots = ImageSlots.safeParse(manifest.slotImages);
          const slotImages = slots.success
            ? (Object.fromEntries(
                Object.entries(slots.data).map(([slotId, entry]) => [
                  slotId,
                  Object.fromEntries(
                    Object.entries(entry.variants ?? {}).flatMap(([viewport, path]) => {
                      if (viewport === 'handheld-4x3') return [];
                      const display = image(path);
                      return display ? [[viewport, display]] : [];
                    }),
                  ),
                ]),
              ) as Partial<Record<SlotId, Partial<Record<ViewportId, DisplayImage>>>>)
            : undefined;
          return [
            gameId,
            {
              // The web gates tile art on logoUrl/coverUrl (the image objects only add srcsets), so both stay.
              ...(manifest.uiLibrary && findGrantableBuild(deps, gameId, buildId)
                ? { uiLibrary: manifest.uiLibrary, uiLibraryBuildId: buildId }
                : {}),
              ...(manifest.logoInArt !== undefined ? { logoInArt: manifest.logoInArt } : {}),
              ...(manifest.logo
                ? {
                    logoUrl: manifest.sharedUrls?.[manifest.logo]
                      ? assetUrl(manifest.sharedUrls[manifest.logo]!)
                      : assetUrl(manifest.logo),
                  }
                : {}),
              ...(coverImage ? { coverImage } : {}),
              ...(logoImage ? { logoImage } : {}),
              ...(slotImages ? { slotImages } : {}),
              ...(manifest.loading
                ? {
                    loadingUrls: {
                      ...(loadingPortraitUrl ? { portrait: loadingPortraitUrl } : {}),
                      landscape: loadingLandscapeUrl!,
                    },
                  }
                : {}),
              ...(loadingLandscape && (loadingPortrait || !manifest.loading?.portrait)
                ? {
                    loadingImages: {
                      portrait: loadingPortrait ?? loadingLandscape!,
                      landscape: loadingLandscape,
                    },
                  }
                : {}),
              ...(manifest.loadingMusic
                ? {
                    loadingMusicUrl: manifest.sharedUrls?.[manifest.loadingMusic]
                      ? assetUrl(manifest.sharedUrls[manifest.loadingMusic]!)
                      : assetUrl(manifest.loadingMusic),
                  }
                : {}),
              ...(manifest.genres ? { choices: { genre: manifest.genres } } : {}),
              ...(manifest.description ? { tagline: manifest.description } : {}),
              ...(manifest.tags ? { tags: manifest.tags } : {}),
              ...(cover
                ? {
                    coverUrl: manifest.sharedUrls?.['media/thumbnail.png']
                      ? assetUrl(manifest.sharedUrls['media/thumbnail.png']!)
                      : `${base}/thumbnail.png`,
                  }
                : {}),
              ...(trailer ? { trailerUrl: `${base}/trailer-landscape.mp4` } : {}),
            },
          ] as const;
        }),
      )),
    );
  }
  return new Map(entries);
}
