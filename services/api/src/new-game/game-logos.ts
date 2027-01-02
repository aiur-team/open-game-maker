import { schema } from '@ogm/db';
import { inArray } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { readBlob } from '../build-chat/attachments.js';
import { type GameRow, ownerCheck } from '../games/games.js';
import type { GameMedia } from '../games/media.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { backgroundPortrait, portraitVariantId } from './background-portrait.js';
import { backgroundFile } from './backgrounds.js';
import { storedLogoProvenance } from './logo-provenance.js';
import { findRequest, logoMeta, previewPath, settleLogoOptions, type LogoRequest } from './logos.js';

const table = schema.newGameLogoRequests;
type LogoSelection = NonNullable<GameRow['newGameLogo']>;

const gameLogoFile = (id: string, index: number) => `${id}-${index}.png`;

function logoFallbacks(choice: LogoSelection): NonNullable<LogoSelection['fallbacks']> {
  return (
    choice.fallbacks ??
    (choice.fallbackRequestId ? [{ requestId: choice.fallbackRequestId, awaiting: choice.awaitingFallback }] : [])
  );
}

export function gameLogoRequests(deps: AppDeps, games: GameRow[]): Map<string, LogoRequest> {
  const ids = [
    ...new Set(
      games.flatMap(({ newGameLogo }) =>
        newGameLogo
          ? [
              newGameLogo.requestId,
              ...logoFallbacks(newGameLogo).map(({ requestId }) => requestId),
              ...(newGameLogo.background ? [newGameLogo.background, portraitVariantId(newGameLogo.background)] : []),
            ]
          : [],
      ),
    ),
  ];
  if (!ids.length) return new Map();
  const rows = deps.db.select().from(table).where(inArray(table.id, ids)).all();
  return new Map(rows.map((row) => [row.id, row]));
}

function readyGameLogo(request: LogoRequest | undefined, index: number) {
  const generated = request?.generated;
  const hash = generated?.hashes[index];
  if (request && generated && hash) {
    const provenance = storedLogoProvenance(generated.provenance?.[index]);
    // Only a receipt for exactly the selected bytes is carried; another option's or a stale one is dropped.
    const carried = provenance?.receipt.output.blob === hash ? { provenance } : {};
    return { status: 'ready' as const, requestId: request.id, index, hash, source: generated.source, ...carried };
  }
}

export async function gameLogoSelection(deps: AppDeps, game: GameRow, requests?: ReadonlyMap<string, LogoRequest>) {
  const choice = game.newGameLogo;
  if (!choice) return undefined;
  const lookup = (id: string) => (requests ? requests.get(id) : findRequest(deps, id));
  async function resolve(id: string, index: number | null, awaiting: LogoSelection['awaitingRequest']) {
    const row = lookup(id);
    if (!row) {
      if (awaiting && Date.now() < awaiting.expiresAt) return { status: 'pending' as const };
      return undefined;
    }
    /* One that was there when it was chosen was checked then, and stays when its maker is no owner any more. */
    if (awaiting && (!userHasOwnerRights(deps.db, game, row.ownerId) || Date.parse(row.createdAt) > awaiting.expiresAt))
      return undefined;
    const request =
      index === null && row.status === 'pending' ? await settleLogoOptions(deps, row).catch(() => row) : row;
    return (
      readyGameLogo(request, index ?? 0) ?? (request.status === 'pending' ? { status: 'pending' as const } : undefined)
    );
  }
  const primary = await resolve(choice.requestId, choice.index, choice.awaitingRequest);
  if (primary) return primary;
  if (choice.index === null) {
    for (const { requestId, awaiting } of logoFallbacks(choice)) {
      if (requestId === choice.requestId) continue;
      const fallback = await resolve(requestId, null, awaiting);
      if (fallback) return fallback;
    }
  }
  return { status: 'failed' as const };
}

/** The Background tab's pick: the game's thumbnail background until a build ships its own, under the logo layer. */
function gameBackground(deps: AppDeps, game: GameRow, requests?: ReadonlyMap<string, LogoRequest>) {
  const id = game.newGameLogo?.background;
  const row = id ? (requests?.get(id) ?? findRequest(deps, id)) : undefined;
  const hash = row?.kind === 'background' ? row.generated?.hashes[0] : undefined;
  return row && hash ? { file: backgroundFile(row.id), hash, row } : undefined;
}

export async function gameLogoMedia(deps: AppDeps, game: GameRow, requests?: ReadonlyMap<string, LogoRequest>) {
  const media = `/api/v1/games/${encodeURIComponent(game.id)}/new-game-logo/`;
  const background = gameBackground(deps, game, requests);
  const portrait = background && (await backgroundPortrait(deps, background.row, requests));
  const backdrop: { backgroundUrl?: string; backgroundPortraitUrl?: string } = background
    ? { backgroundUrl: media + background.file, ...(portrait ? { backgroundPortraitUrl: media + portrait.file } : {}) }
    : {};
  const logo = await gameLogoSelection(deps, game, requests);
  if (!logo) return backdrop;
  if (logo.status !== 'ready') return { ...backdrop, logoStatus: logo.status };
  return {
    ...backdrop,
    logoUrl: media + gameLogoFile(logo.requestId, logo.index),
    logoMeta: logoMeta(logo.source),
  };
}

/** The logo of a game that got another name since, for its owner to make one with the new name from (#5212). */
async function renamedLogo(
  deps: AppDeps,
  game: GameRow,
  viewerId: string,
  requests?: ReadonlyMap<string, LogoRequest>,
  owns = ownerCheck(deps.db, viewerId),
) {
  if (!owns(game)) return {};
  const logo = await gameLogoSelection(deps, game, requests);
  if (logo?.status !== 'ready') return {};
  const row = requests?.get(logo.requestId) ?? findRequest(deps, logo.requestId);
  if (row?.ownerId !== viewerId || row.title === game.title) return {};
  const look = { ...(row.lookId ? { lookId: row.lookId } : {}), ...(row.vibe ? { vibe: row.vibe } : {}) };
  const { requestId, index } = logo;
  const background = game.newGameLogo?.background;
  const url = previewPath(requestId, index);
  return { renamedLogo: { requestId, index, ...(background ? { background } : {}), url, title: row.title, look } };
}

/** What a signed-in viewer gets of a game's art: its New Game logo and background, and the offer of a new logo. */
export async function artworkWithLogo(
  deps: AppDeps,
  game: GameRow,
  artwork: GameMedia | undefined,
  viewerId: string,
  requests?: ReadonlyMap<string, LogoRequest>,
  owns = ownerCheck(deps.db, viewerId),
) {
  const media = withWizardLogo(artwork, await gameLogoMedia(deps, game, requests));
  return { ...media, ...(await renamedLogo(deps, game, viewerId, requests, owns)) };
}

export async function gameLogoBytes(deps: AppDeps, game: GameRow, path: string): Promise<Buffer> {
  const background = gameBackground(deps, game);
  const portrait = background && path !== background.file && (await backgroundPortrait(deps, background.row));
  const image = background && path === background.file ? background : portrait && path === portrait.file && portrait;
  if (image) {
    const bytes = await readBlob(deps.blobStore, image.hash);
    if (!bytes) throw new HttpError(404, 'logo_not_found');
    return bytes;
  }
  const selected = await gameLogoSelection(deps, game);
  if (selected?.status !== 'ready' || path !== gameLogoFile(selected.requestId, selected.index))
    throw new HttpError(404, 'logo_not_found');
  const bytes = await readBlob(deps.blobStore, selected.hash);
  if (!bytes) throw new HttpError(404, 'logo_not_found');
  return bytes;
}

export function withWizardLogo(media: GameMedia | undefined, wizard: Awaited<ReturnType<typeof gameLogoMedia>>) {
  // A build's own thumbnail wins; until then the New Game background is the cover, under the logo layer.
  const { backgroundUrl, backgroundPortraitUrl, ...logo } = wizard;
  const cover = backgroundUrl && !media?.coverUrl ? { coverUrl: backgroundUrl } : {};
  // Both shapes of the background make the loading art until a build ships its own, the logo layered on top.
  const loading =
    backgroundUrl && backgroundPortraitUrl
      ? { loadingUrls: { landscape: backgroundUrl, portrait: backgroundPortraitUrl } }
      : undefined;
  const wizardLoading =
    loading && !media?.loadingUrls && !media?.loadingImages && !media?.slotImages?.loading ? loading : {};
  if (!('logoUrl' in logo)) return { ...media, ...logo, ...cover, ...wizardLoading };
  const result = { ...media, ...logo, ...cover, ...wizardLoading, logoImage: undefined };
  if (!media?.logoInArt) return result;
  // The shell can layer the wizard's logo only on title-free backgrounds. Keep the original build intact.
  const slotImages = { ...media.slotImages };
  delete slotImages.tile;
  delete slotImages.loading;
  return {
    ...result,
    logoInArt: false,
    coverUrl: backgroundUrl,
    coverImage: undefined,
    loadingUrls: loading?.loadingUrls,
    loadingImages: undefined,
    slotImages,
  };
}
