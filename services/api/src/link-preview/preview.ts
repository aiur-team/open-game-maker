import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { readRoomCode } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import { appPageOrigin } from '../app/browser-origins.js';
import { sameSecret } from '../app/internal-auth.js';
import type { AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { ensureSocialImage } from '../builds/display-images.js';
import type { GameRow } from '../games/games.js';
import { gameMediaBuilds } from '../games/media.js';
import { cardAddress, cardFiles, isCardUrl, publishedMedia, storedCards } from '../games/published-card.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { hashOf } from '../invites/tokens.js';
import { linkOfCode } from '../short-codes/links.js';
import { playTokenSecret } from '../play-tokens/token.js';

export type PreviewSurface = 'join' | 'welcome';
export type LinkPreview = {
  kind: 'game' | 'play' | 'room';
  title: string;
  image?: string;
  imageType?: 'image/jpeg' | 'image/png';
};

const FILE_NAME = /^[0-9a-f]{64}\.(?:jpg|png)$/u;
const TOKEN_PART = /^[A-Za-z0-9_-]{1,512}$/u;

export function isPublicPreviewGame(game: GameRow): boolean {
  return game.delistedAt === null && !game.test && game.visibility === 'listed' && game.releaseState === 'released';
}

const imageMime = (path: string): 'image/jpeg' | 'image/png' =>
  /\.png(?:$|\?)/u.test(path) ? 'image/png' : 'image/jpeg';

const imageSecret = (deps: AppDeps): string => playTokenSecret(deps) ?? deps.config.roomGrantSecret;

function signPreviewImageToken(secret: string, gameId: string, file: string): string {
  const body = Buffer.from(JSON.stringify({ g: gameId, f: file })).toString('base64url');
  const sig = createHmac('sha256', secret).update(`link-preview-image\n${body}`).digest('base64url');
  return `${body}.${sig}`;
}

function verifyPreviewImageToken(secret: string, rawToken: string): { gameId: string; file: string } | null {
  const stripped = rawToken.replace(/\.(?:jpg|png)$/u, '');
  const parts = stripped.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig || !TOKEN_PART.test(body) || !TOKEN_PART.test(sig)) return null;
  const expected = createHmac('sha256', secret).update(`link-preview-image\n${body}`).digest('base64url');
  if (!sameSecret(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { g?: unknown; f?: unknown };
    if (
      typeof parsed.g !== 'string' ||
      parsed.g.length === 0 ||
      parsed.g.length > 128 ||
      typeof parsed.f !== 'string' ||
      !FILE_NAME.test(parsed.f)
    ) {
      return null;
    }
    return { gameId: parsed.g, file: parsed.f };
  } catch {
    return null;
  }
}

function candidateBuildIds(deps: AppDeps, gameId: string): string[] {
  const ids = [currentPublishedBuild(deps, gameId), gameMediaBuilds(deps, [gameId])[0]?.buildId];
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

async function resolvePreviewImage(
  deps: AppDeps,
  game: GameRow,
  request: Request,
): Promise<{ url: string; type: 'image/jpeg' | 'image/png' } | undefined> {
  if (deps.config.production) {
    const url = publishedMedia(deps, [game.id]).get(game.id)?.socialImageUrl;
    return url && isCardUrl(url) ? { url, type: imageMime(url) } : undefined;
  }
  const [buildId] = candidateBuildIds(deps, game.id);
  if (!buildId) return undefined;
  let directory: string;
  try {
    directory = buildDir(deps.config.gamesRoot, game.id, buildId);
  } catch {
    return undefined;
  }
  if (!(await isComplete(directory))) return undefined;
  const relative = await ensureSocialImage(directory, deps.config.gamesRoot);
  if (!relative) return undefined;
  const file = basename(relative);
  const gamesCdnOrigin = deps.config.gamesCdnOrigin;
  const cdnSecret = playTokenSecret(deps);
  if (gamesCdnOrigin && cdnSecret) {
    const card = storedCards(deps.db, [game.id]).get(game.id);
    if (card && cardFiles(card).has(file)) {
      return { url: cardAddress(gamesCdnOrigin, cdnSecret, file), type: imageMime(file) };
    }
  }
  const token = signPreviewImageToken(imageSecret(deps), game.id, file);
  const ext = file.endsWith('.png') ? 'png' : 'jpg';
  const url = new URL(`/api/v1/link-preview/image/${token}.${ext}`, appPageOrigin(deps.config, request)).href;
  return { url, type: imageMime(file) };
}

export async function readPreviewImage(
  deps: AppDeps,
  rawToken: string,
): Promise<{ bytes: Buffer; type: 'image/jpeg' | 'image/png' } | null> {
  const claims = verifyPreviewImageToken(imageSecret(deps), rawToken);
  if (!claims) return null;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, claims.gameId)).get();
  if (!game || game.delistedAt !== null || game.test) return null;
  for (const buildId of candidateBuildIds(deps, game.id)) {
    let directory: string;
    try {
      directory = buildDir(deps.config.gamesRoot, game.id, buildId);
    } catch {
      continue;
    }
    if (!(await isComplete(directory))) continue;
    try {
      const bytes = await readFile(join(directory, 'media', 'ogm-variants', claims.file));
      return { bytes, type: imageMime(claims.file) };
    } catch {
      continue;
    }
  }
  return null;
}

export async function resolveGamePreview(
  deps: AppDeps,
  ref: string,
  by: 'id' | 'ref',
  request: Request,
): Promise<LinkPreview | null> {
  if (!ref || ref.length > 128) return null;
  const game =
    by === 'id'
      ? (deps.db.select().from(schema.games).where(eq(schema.games.id, ref)).get() ?? null)
      : findGameBySlugOrId(deps.db, ref);
  if (!game || !isPublicPreviewGame(game)) return null;
  const image = await resolvePreviewImage(deps, game, request);
  return { kind: 'game', title: game.title, ...(image ? { image: image.url, imageType: image.type } : {}) };
}

function validInvitationGame(
  deps: AppDeps,
  invitation: typeof schema.invitations.$inferSelect | undefined,
  surface: PreviewSurface,
  nowMs: number,
): { kind: 'play' | 'room'; game: GameRow } | null {
  if (!invitation || invitation.revokedAt !== null || Date.parse(invitation.expiresAt) <= nowMs) return null;
  if (invitation.kind === 'play') {
    if (invitation.acceptedAt !== null) return null;
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, invitation.gameId)).get();
    if (!game || game.delistedAt !== null || game.test) return null;
    return { kind: 'play', game };
  }
  if (surface !== 'join' || !invitation.roomId) return null;
  if (invitation.email !== '' && invitation.acceptedAt !== null) return null;
  const room = deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, invitation.roomId)).get();
  if (!room || room.gameId !== invitation.gameId || room.endedAt !== null) return null;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, room.gameId)).get();
  if (!game || game.delistedAt !== null || game.test) return null;
  return { kind: 'room', game };
}

function isValidCode(code: string | undefined): code is string {
  if (!code || code.length > 256 || /\s/u.test(code)) return false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charCodeAt(i);
    if (ch <= 0x1f || ch === 0x7f) return false;
  }
  return true;
}

/** Wrong room codes in an hour: ten from one address, and a hundred from all, since anybody may ask for a preview. */
export function createPreviewGuesses() {
  const address = createRateLimiter(10);
  const everybody = createRateLimiter(100);
  return {
    spent: (ip: string): boolean => address.spent(ip) || everybody.spent('all'),
    count(ip: string): void {
      address(ip);
      everybody('all');
    },
  };
}
export type PreviewGuesses = ReturnType<typeof createPreviewGuesses>;

export async function resolveInvitePreview(
  deps: AppDeps,
  code: string | undefined,
  surface: PreviewSurface,
  ip: string,
  guesses: PreviewGuesses,
  request: Request,
  nowMs = Date.now(),
): Promise<LinkPreview | null> {
  if (!isValidCode(code)) return null;
  let resolved: { kind: 'play' | 'room'; game: GameRow } | null;
  const roomCode = readRoomCode(code);
  if (roomCode) {
    if (surface !== 'join' || guesses.spent(ip)) return null;
    const invitation = deps.db.select().from(schema.invitations).where(eq(schema.invitations.roomCode, roomCode)).get();
    resolved = validInvitationGame(deps, invitation, surface, nowMs);
    if (!resolved) {
      guesses.count(ip);
      return null;
    }
  } else {
    const invitation = deps.db
      .select()
      .from(schema.invitations)
      .where(eq(schema.invitations.tokenHash, hashOf(code)))
      .get();
    resolved = validInvitationGame(deps, invitation, surface, nowMs);
    if (!resolved) return null;
  }
  const image = await resolvePreviewImage(deps, resolved.game, request);
  return {
    kind: resolved.kind,
    title: resolved.game.title,
    ...(image ? { image: image.url, imageType: image.type } : {}),
  };
}

/** A short link shows what its page shows: the card of a public game, and nothing for a task. */
export async function resolveShortLinkPreview(
  deps: AppDeps,
  code: string | undefined,
  ip: string,
  guesses: PreviewGuesses,
  request: Request,
): Promise<LinkPreview | null> {
  if (!isValidCode(code) || guesses.spent(ip)) return null;
  const link = linkOfCode(deps, code);
  if (!link) {
    guesses.count(ip);
    return null;
  }
  return link.kind === 'snapshot' && link.gameId ? resolveGamePreview(deps, link.gameId, 'id', request) : null;
}
