import type { WorkRunner } from '@ogm/contracts';

import type { GitHubRequest, IssuesClient } from '../github/issues.js';
import type { IntakeDeps } from '../intake/types.js';
import { createOnce, record, split } from './github-reads.js';

const TODO = 'agent:todo';

/**
 * Intake's daemon, spend-cap and queue seams when the work runner replaces aiur dispatch (#3428). Every game is
 * worked under the `agent:` prefix, OGM's own reservation is the budget fence (no aiur cap), and the moment intake
 * marks a ticket `agent:todo` becomes `WorkRunner.start`, which also adds `agent:queued` and `source:app`.
 */
export function workRunnerIntake(
  runner: WorkRunner,
  issues: IssuesClient,
  request: GitHubRequest,
  queueRepo: string,
  wakeWorker: () => Promise<void> = async () => undefined,
): Pick<IntakeDeps, 'backend' | 'fleet' | 'aiurForGame' | 'issues' | 'queueRepo'> {
  // The plan's order reaches the launcher only as GitHub dependencies: it holds a ticket with an open blocker.
  async function linkBlockers(repo: string, issue: number): Promise<void> {
    const read = async (number: number) =>
      record(
        (await request('GET /repos/{owner}/{repo}/issues/{issue_number}', { ...split({ repo }), issue_number: number }))
          .data,
      );
    const body = String((await read(issue)).body ?? '');
    for (const [, blocker] of body.matchAll(/^Blocked by #(\d+)$/gm)) {
      // A blocker already closed is satisfied.
      if ((await read(Number(blocker))).state !== 'open') continue;
      if (!issues.blockBy) throw new Error('GitHub issue dependencies are unavailable');
      await issues.blockBy(repo, issue, Number(blocker));
    }
  }
  async function addLabels(repo: string, issue: number, names: string[]): Promise<void> {
    const rest = names.filter((name) => name !== TODO);
    if (rest.length) await issues.addLabels(repo, issue, rest);
    if (rest.length === names.length) return;
    await linkBlockers(repo, issue);
    await runner.start({ repo, issue }, `intake-${issue}`);
  }
  return {
    backend: 'github',
    queueRepo,
    fleet: {
      async ensureDaemon(key) {
        // The launcher reads the label queue of the instance repository only; a game elsewhere would wait forever.
        if (key.repo.toLowerCase() !== queueRepo.toLowerCase())
          return { status: 'stopped', reasons: [`the work queue only launches tickets in ${queueRepo}`] };
        const daemon = {
          ...key,
          checkoutPath: '',
          unit: '',
          envFile: '',
          port: 0,
          clientToken: '',
          status: 'running' as const,
        };
        return { status: 'running', daemon, labelPrefix: 'agent' };
      },
    },
    async aiurForGame() {
      // A New Game's child is queued while its request still blocks it, so the start's own wake finds it held.
      return { setSpendCap: async () => undefined, refresh: wakeWorker };
    },
    issues: {
      ...issues,
      // One POST per create: a lost acknowledgment surfaces as `OutcomeUnknownError`, which intake recovers by marker.
      create: (repo, issue) => {
        const marker = /gm-job:(\S+)\s+gm-ticket:(\S+)\s/.exec(issue.body);
        return createOnce(request, repo, issue, { jobId: marker?.[1] ?? 'unknown', key: marker?.[2] ?? 'unknown' });
      },
      addLabel: (repo, issue, name) => addLabels(repo, issue, [name]),
      addLabels,
    },
  };
}
