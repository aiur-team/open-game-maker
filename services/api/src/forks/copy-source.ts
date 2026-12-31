import { ROOT_GAME_PATH, type CommitOp, type CommitResult, type PastLeft } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import { CommitUnavailable } from '../releases/commit-client.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { ForkError } from './fork-source.js';

type CreateOp = Extract<CommitOp, { kind: 'create_game' }>;

async function executeFork(runtime: ReleaseRuntime, operation: CreateOp) {
  let result: CommitResult;
  try {
    result = await runtime.commit.execute(operation);
  } catch (error) {
    if (!(error instanceof CommitUnavailable)) throw error;
    result = await runtime.commit.execute(operation);
  }
  if (!result.ok) throw new ForkError('gate_refused', 502, { verdict: result.verdict });
  return result;
}

const WHAT = {
  key: 'a key',
  random: 'a string that may be a key',
  asset: 'an asset that may not be passed on',
  personal: 'personal data that the release does not hand on',
  excluded: 'a file that stays with its working copy',
  author: 'the name of somebody who made it',
} as const;
const WHY = {
  found: 'its original’s old commits hold what a copy may not get',
  readers: 'more people could read its original’s old commits there',
  unchecked: 'this studio has no list of blocked files to check its original’s old commits with',
} as const;

/** Tells whoever runs the studio where to clean up, never what the files hold. */
async function reportPast(deps: AppDeps, { gameId, from }: CreateOp, { why, found }: PastLeft) {
  deps.log({ event: 'fork_without_history', gameId, from: from!.gameId, why, found });
  const places = found.map(
    ({ path, commit, what }) => `${WHAT[what]} in ${path || 'the commit'} @${commit.slice(0, 9)}`,
  );
  const text = `copy ${gameId} of ${from!.gameId} starts from one commit: ${WHY[why]}`;
  await noteAttention(deps, [text, ...places].join('; '));
}

/** Copies the source of a fork whose row exists. Without a copy the row goes away again. */
export async function copySource(deps: AppDeps, runtime: ReleaseRuntime, operation: CreateOp) {
  const row = eq(schema.games.id, operation.gameId);
  let result: Awaited<ReturnType<typeof executeFork>>;
  try {
    result = await executeFork(runtime, operation);
  } catch (error) {
    deps.db.delete(schema.games).where(row).run();
    throw error;
  }
  const { repository, pastLeft } = result;
  if (repository) {
    /* The original has a repository of its own, so the copy got one too, always a private one (#4714). */
    const { owner: githubOwner, name: githubRepo } = repository;
    const repoUrl = `https://github.com/${githubOwner}/${githubRepo}`;
    const place = { githubOwner, githubRepo, githubPath: ROOT_GAME_PATH, repoUrl, repoVisibility: 'private' as const };
    deps.db.update(schema.games).set(place).where(row).run();
  }
  if (pastLeft) await reportPast(deps, operation, pastLeft);
  return result;
}
