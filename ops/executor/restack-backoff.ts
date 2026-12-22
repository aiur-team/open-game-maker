import type { Pull } from './core-batch-github.ts';
import { rmSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { Attempt } from './restack-recovery.ts';

type Failure = { snapshot: string; attempts: number; retryAt: number };
export type Failures = Record<string, Failure>;

export function removeRepos(intent: Attempt & { prior?: Attempt[] }, state: string, priorOnly = false) {
  for (const attempt of priorOnly ? (intent.prior ?? []) : [intent, ...(intent.prior ?? [])]) {
    const repo = resolve(attempt.repo);
    if (dirname(repo) === resolve(state) && basename(repo).startsWith('restack-'))
      rmSync(repo, { recursive: true, force: true });
  }
}

export function delay(attempts: number) {
  return Math.min(15 * 60_000 * 2 ** Math.min(attempts - 1, 5), 6 * 60 * 60_000);
}

function snapshot(main: string, parent: Pull, stack: Pull[]) {
  return JSON.stringify([
    main,
    parent.head.ref,
    parent.head.sha,
    parent.merge_commit_sha,
    stack
      .map((pull) => [pull.number, pull.head.ref, pull.head.sha, pull.base.ref, pull.base.sha])
      .sort((left, right) => Number(left[0]) - Number(right[0])),
  ]);
}

export function retryDelayed(failures: Failures, event: string, main: string, parent: Pull, stack: Pull[]) {
  const failure = failures[event];
  return failure?.snapshot === snapshot(main, parent, stack) && failure.retryAt > Date.now();
}

export function recordAttempt(
  failures: Failures,
  event: string,
  main: string,
  parent: Pull,
  stack: Pull[],
  failed: boolean,
) {
  if (!failed) {
    if (!failures[event]) return false;
    delete failures[event];
    return true;
  }
  const current = snapshot(main, parent, stack);
  const attempts = failures[event]?.snapshot === current ? failures[event].attempts + 1 : 1;
  failures[event] = { snapshot: current, attempts, retryAt: Date.now() + delay(attempts) };
  return true;
}
