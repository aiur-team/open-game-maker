#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// A merge queue run tests one state of the queue. GitHub gives each state its own branch and removes the branch when the
// queue is rebuilt, but it lets the run go on, and that run keeps the runners the new states wait for (#4830).
const QUEUE = 'gh-readonly-queue/';

/** The unfinished runs whose commit no queue branch holds. */
export function abandonedRuns(runs, queueBranches) {
  return runs.filter(
    ({ status, event, head_branch: branch, head_sha: sha }) =>
      status !== 'completed' &&
      event === 'merge_group' &&
      branch.startsWith(QUEUE) &&
      queueBranches.get(branch) !== sha,
  );
}

/** Queue branch to commit, from `git ls-remote`. */
export function parseBranches(listing) {
  return new Map(
    listing
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ref] = line.split('\t');
        return [ref.replace('refs/heads/', ''), sha];
      }),
  );
}

/**
 * Cancels what has no queue branch in two looks. The runs are read before the branches, and a branch is there before its
 * run, so a run that starts in between is never taken for an abandoned one. An unreadable list throws: nothing is
 * cancelled on a guess.
 */
export async function cancelAbandoned({ listRuns, listBranches, cancel, wait, log = console.log }) {
  const first = abandonedRuns(await listRuns(), await listBranches());
  if (!first.length) return log('Every queue run still has its branch.');
  await wait();
  const gone = abandonedRuns(first, await listBranches());
  for (const run of gone) {
    await cancel(run.id);
    log(`Cancelled run ${run.id}: ${run.head_branch} is no longer in the queue.`);
  }
}

async function main() {
  const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL } = process.env;
  const api = async (path, method = 'GET') => {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/${path}`, {
      method,
      headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(30_000),
    });
    // 409: the run ended by itself in the meantime.
    if (!response.ok && !(method === 'POST' && response.status === 409))
      throw new Error(`${method} ${path} answered ${response.status}`);
    return response;
  };
  await cancelAbandoned({
    listRuns: async () =>
      (await (await api('workflows/ci.yml/runs?event=merge_group&per_page=100')).json()).workflow_runs,
    listBranches: async () =>
      parseBranches(
        execFileSync('git', ['ls-remote', 'origin', `refs/heads/${QUEUE}*`], { encoding: 'utf8', timeout: 60_000 }),
      ),
    cancel: (id) => api(`runs/${id}/cancel`, 'POST'),
    wait: () => sleep(20_000),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
