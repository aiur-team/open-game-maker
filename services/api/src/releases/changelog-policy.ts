import type { ChangeNote } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';

function cleanText(text: string): string {
  const unsafe = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|(?:https?:\/\/|www\.)\S+|(^|\s)@[A-Z0-9_]+\b/i;
  return unsafe.test(text) ? '(edited)' : text.trim();
}

type RepoPolicy = { repoVisibility: string; githubOwner: string | null; githubRepo: string | null };

function allowedLink(value: string | undefined, game: RepoPolicy | undefined) {
  if (!value || game?.repoVisibility !== 'public' || !game.githubOwner || !game.githubRepo) return undefined;
  try {
    const url = new URL(value);
    const segments = url.pathname.split('/').filter(Boolean);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'github.com' ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      segments.length !== 4 ||
      segments[0]?.toLowerCase() !== game.githubOwner.toLowerCase() ||
      segments[1]?.toLowerCase() !== game.githubRepo.toLowerCase() ||
      !['issues', 'pull'].includes(segments[2] ?? '') ||
      !/^[1-9]\d*$/u.test(segments[3] ?? '')
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Only known public fields and links to this public repository leave the release API. */
export function sanitizeChangelog(deps: AppDeps, gameId: string, changelog: { summary: string; items: ChangeNote[] }) {
  const game = deps.db
    .select({
      repoVisibility: schema.games.repoVisibility,
      githubOwner: schema.games.githubOwner,
      githubRepo: schema.games.githubRepo,
    })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  return sanitizeForRepo(game, changelog);
}

export function sanitizeForRepo(game: RepoPolicy | undefined, changelog: { summary: string; items: ChangeNote[] }) {
  return {
    summary: cleanText(changelog.summary),
    items: changelog.items.map((item): ChangeNote => {
      const url = allowedLink(item.url, game);
      return {
        kind: item.kind,
        text: cleanText(item.text),
        ...(item.jobId ? { jobId: item.jobId } : {}),
        ...(item.txId ? { txId: item.txId } : {}),
        ...(item.source ? { source: item.source } : {}),
        ...(item.revision ? { revision: item.revision } : {}),
        ...(item.impact ? { impact: item.impact } : {}),
        ...(url ? { url } : {}),
      };
    }),
  };
}
