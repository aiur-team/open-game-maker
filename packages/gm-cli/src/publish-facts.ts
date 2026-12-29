import { CommandError, UsageError } from './command.js';
import { movedCommit, readRepoMove, type RepoMove } from '@ogm/game-repo-template/release-commit-map';

type Request = (url: string, init: RequestInit) => Promise<{ status: number; body: string }>;

export type Facts = {
  gameId: string;
  publishBindingVersion: number | null;
  slug: string;
  repoPath: string;
  repoVisibility: 'public' | 'private';
  listed: boolean;
  releaseState: string | null;
  requireGameGrants: boolean;
  instanceAudience: 'public' | 'private';
  checkout: string;
  daemonPort: number | null;
  repo: { owner: string; name: string };
  lastReviewedSha: string | null;
  previousBuildSha: string | null;
  publishedBuildSha: string | null;
  publishedReleaseId: string | null;
  servingBuildId: string | null;
  /** A change from outside was handed in for this game, so its code is built closed off (#4698). */
  outsideCode: boolean;
  servingBuildSha: string | null;
  publishedTag: string | null;
  /** Set when the game moved to this repository; the stored commits of its earlier releases then need translating. */
  move?: RepoMove;
};

export async function readFacts(
  api: string,
  token: string,
  slug: string,
  request: Request,
  home: string,
): Promise<Facts> {
  const url = `${api}/internal/operator/games/${encodeURIComponent(slug)}`;
  const { status, body } = await request(url, {
    headers: { 'x-ogm-internal': token },
    signal: AbortSignal.timeout(20_000),
  });
  if (status === 404) throw new UsageError(`game "${slug}" is not registered at ${api}`, 'register the game first');
  if (status === 401) throw new UsageError(`the API at ${api} refused the internal token`, 'check api.env');
  if (status !== 200) throw new CommandError(`the API answered HTTP ${status} for game "${slug}": ${body}`);
  let answer: {
    game?: {
      id?: string;
      slug?: string | null;
      repoVisibility?: 'public' | 'private' | null;
      repo?: { path?: string | null; owner?: string | null; name?: string | null };
    };
    publishBindingVersion?: number;
    visibility?: 'listed' | 'private';
    releaseState?: string | null;
    requireGameGrants?: boolean;
    instanceAudience?: 'public' | 'private';
    daemon?: { checkoutPath?: string | null; port?: number | null } | null;
    latestPrototypeReview?: { sha?: string } | null;
    build?: { gitSha?: string } | null;
    publishedBuild?: { gitSha?: string | null; releaseId?: string; gitTag?: string } | null;
    outsideCode?: boolean;
    servingBuild?: { id?: string; gitSha?: string | null; releaseId?: string | null } | null;
  };
  try {
    answer = JSON.parse(body) as typeof answer;
  } catch {
    throw new CommandError(`the API's answer for game "${slug}" is not JSON: ${body.slice(0, 200)}`);
  }
  const published = answer.publishedBuild;
  const validPublished =
    published === null ||
    (!!published &&
      typeof published.releaseId === 'string' &&
      !!published.releaseId &&
      typeof published.gitTag === 'string' &&
      !!published.gitTag &&
      (published.gitSha === null ||
        (typeof published.gitSha === 'string' && /^[a-f0-9]{40}$/u.test(published.gitSha))));
  if (!validPublished)
    throw new CommandError('The API does not provide a valid release boundary. Update the API before publishing.');
  const gameId = answer.game?.id ?? '';
  // `''` is a standalone game at the repository root; only a missing path means no source is registered.
  const repoPath = answer.game?.repo?.path;
  if (!gameId) throw new CommandError(`the API's answer for "${slug}" carried no game id`);
  if (repoPath == null)
    throw new UsageError(`game "${slug}" has no repository folder registered`, 'register the game first');
  const serving = answer.servingBuild;
  const servingRelease = serving?.releaseId && serving.releaseId === published?.releaseId ? serving : null;
  const repo = { owner: answer.game?.repo?.owner ?? '', name: answer.game?.repo?.name ?? '' };
  const move = readRepoMove(home, gameId, repo);
  return {
    gameId,
    publishBindingVersion: answer.publishBindingVersion ?? null,
    slug: answer.game?.slug || slug,
    repoPath,
    repoVisibility: answer.game?.repoVisibility === 'private' ? 'private' : 'public',
    listed: answer.visibility === 'listed',
    releaseState: answer.releaseState ?? null,
    requireGameGrants: answer.requireGameGrants === true,
    instanceAudience: answer.instanceAudience === 'private' ? 'private' : 'public',
    checkout: answer.daemon?.checkoutPath ?? '',
    daemonPort: answer.daemon?.port ?? null,
    repo,
    lastReviewedSha: movedCommit(move, answer.latestPrototypeReview?.sha ?? null),
    previousBuildSha: movedCommit(move, answer.build?.gitSha ?? null),
    publishedBuildSha: answer.publishedBuild?.gitSha ?? null,
    publishedReleaseId: answer.publishedBuild?.releaseId ?? null,
    servingBuildId: servingRelease?.id ?? null,
    outsideCode: answer.outsideCode === true,
    servingBuildSha: movedCommit(move, servingRelease?.gitSha ?? null),
    publishedTag: answer.publishedBuild?.gitTag ?? null,
    ...(move ? { move } : {}),
  };
}
