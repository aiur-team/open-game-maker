import { ROOT_GAME_PATH, type CommitOp, type CommitResult } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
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
  const { repository } = result;
  if (repository) {
    /* The original has a repository of its own, so the copy got one too, always a private one (#4714). */
    const { owner: githubOwner, name: githubRepo } = repository;
    const repoUrl = `https://github.com/${githubOwner}/${githubRepo}`;
    const place = { githubOwner, githubRepo, githubPath: ROOT_GAME_PATH, repoUrl, repoVisibility: 'private' as const };
    deps.db.update(schema.games).set(place).where(row).run();
  }
  return result;
}
