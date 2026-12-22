import { freeLibraryHashes } from '@ogm/asset-cards';
import { grantsFile, hostFileGrants, noFileGrant, type HostFileGrant } from '@ogm/asset-cards/host-grants';
import { ROOT_GAME_PATH } from '@ogm/contracts';

import type { Repository } from '../types.js';
import type { BoundaryInput } from './types.js';

type Allow = HostFileGrant['allow'];
type CheckedFile = { path: string; sha256?: string | undefined };

/**
 * The host's file grants for one game (#3660). The API sets `hostFileGrants` only for an unlisted game on a private
 * instance, and `repository.visibility` is GitHub's own answer. Every check calls this again: nothing is kept.
 */
export function readFileGrants(
  home: string | undefined,
  repository: Repository,
  game: { gameId: string; slug?: string | undefined; hostFileGrants?: true | undefined },
): HostFileGrant[] | undefined {
  if (home === undefined || game.slug === undefined || game.hostFileGrants !== true) return undefined;
  return hostFileGrants(home, {
    gameId: game.gameId,
    slug: game.slug,
    repo: repository,
    listed: false,
    instanceAudience: 'private',
    repoVisibility: repository.visibility,
  });
}

/** Only a private repository that one game owns, whose lock says it is private, can use a grant. */
function grantsFor(input: BoundaryInput): HostFileGrant[] | undefined {
  return input.visibility === 'private' && input.gamePath === ROOT_GAME_PATH && input.lockfile?.audience === 'private'
    ? input.fileGrants
    : undefined;
}

/** A copy of a library file also needs the host library's own word that it is free; the game's lock says nothing. */
export async function withFreeLibraryCopies(input: BoundaryInput, assetsRoot?: string | null): Promise<BoundaryInput> {
  const copies = (grantsFor(input) ?? []).filter(({ allow }) => allow === 'library-copy');
  if (!copies.length || !assetsRoot) return input;
  return { ...input, freeLibraryCopies: await freeLibraryHashes(assetsRoot, new Set(copies.map((c) => c.sha256))) };
}

/** True when the host allows exactly these bytes at exactly this path. */
export function fileGranted(input: BoundaryInput, allow: Allow, file: CheckedFile): boolean {
  if (allow === 'library-copy' && !input.freeLibraryCopies?.has(file.sha256 ?? '')) return false;
  return grantsFile(grantsFor(input), allow, file);
}

/** The end of a refusal that a grant could lift; empty when the game cannot have grants. */
export const missingGrant = (input: BoundaryInput, allow: Allow): string =>
  grantsFor(input) ? noFileGrant(allow) : '';
