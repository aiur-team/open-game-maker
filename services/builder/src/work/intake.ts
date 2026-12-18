import type { WorkRunner } from '@ogm/contracts';

import type { IssuesClient } from '../github/issues.js';
import type { IntakeDeps } from '../intake/types.js';

const TODO = 'agent:todo';

/**
 * Intake's daemon, spend-cap and queue seams when the work runner replaces aiur dispatch (#3428). Every game is
 * worked under the `agent:` prefix, OGM's own reservation is the budget fence (no aiur cap), and the moment intake
 * marks a ticket `agent:todo` becomes `WorkRunner.start`, which also adds `agent:queued` and `source:app`.
 */
export function workRunnerIntake(
  runner: WorkRunner,
  issues: IssuesClient,
): Pick<IntakeDeps, 'fleet' | 'aiurForGame' | 'issues'> {
  async function addLabels(repo: string, issue: number, names: string[]): Promise<void> {
    const rest = names.filter((name) => name !== TODO);
    if (rest.length) await issues.addLabels(repo, issue, rest);
    if (rest.length !== names.length) await runner.start({ repo, issue });
  }
  return {
    fleet: {
      async ensureDaemon(key) {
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
      return { setSpendCap: async () => undefined, refresh: async () => undefined };
    },
    issues: {
      ...issues,
      addLabel: (repo, issue, name) => addLabels(repo, issue, [name]),
      addLabels,
    },
  };
}
