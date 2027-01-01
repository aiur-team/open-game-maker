import { ApiError } from '../../../lib/api/client';

type Refusal = { clashes?: string[]; verdict?: { reasons: { path?: string; detail: string }[] } };

/** Why an offer can't go into `game`, with the files; undefined when the answer names none. */
export function offerRefusal(error: unknown, game: string): string | undefined {
  const { clashes, verdict } = ((error instanceof ApiError && error.body) || {}) as Refusal;
  if (clashes) return `Both games changed the same code, so this can’t be taken yet: ${clashes.join(', ')}`;
  if (!verdict) return undefined;
  const reasons = verdict.reasons.map(({ path, detail }) => (path ? `${path} (${detail})` : detail));
  return `${game} can’t hold this: ${reasons.join('; ')}`;
}
