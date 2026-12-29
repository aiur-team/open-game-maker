import { ApiError } from '../../../lib/api/client';

const FALLBACK = 'This game can’t be forked right now.';
const REASONS: Record<string, string> = {
  game_delisted: 'This game was taken down, so it can’t be forked.',
  not_forkable: 'This game’s owner turned forks off.',
  not_published: 'This game has no published version to fork yet.',
  release_not_found: 'This game’s published version is gone. It can be forked after the next publish.',
  release_incomplete: 'This game’s published version is incomplete. It can be forked after the next publish.',
  terms_not_recorded:
    'This game was made by someone else, and its author’s terms aren’t recorded here yet, so it can’t be forked.',
  terms_forbid_copy: 'The author of this game doesn’t allow copies of it, so it can’t be forked.',
  host_file_grants: 'This game uses files its owner may not share, so it can’t be forked.',
};

/** The server's reason a game cannot be forked, in words for its reader. */
export const forkRefusalText = (code: string, terms?: unknown): string =>
  [REASONS[code] ?? FALLBACK, ...(typeof terms === 'string' && terms ? [`Their terms: ${terms}`] : [])].join(' ');

/** Why making the fork failed. A refused copy brings its own sentence from the commit service. */
export function forkErrorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Couldn’t create your fork';
  const body = error.body as {
    error?: unknown;
    terms?: unknown;
    rights?: unknown;
    verdict?: { reasons?: { detail?: unknown }[] };
  } | null;
  const detail = body?.verdict?.reasons?.[0]?.detail;
  if (typeof detail === 'string') return detail;
  if (typeof body?.error === 'string' && Object.hasOwn(REASONS, body.error))
    return forkRefusalText(body.error, body.terms);
  return error.status === 422 ? 'This game uses assets that can’t be copied' : 'Couldn’t create your fork';
}
