import type { RepositoryAccess } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';

/**
 * Whether the agent account may push to an import's repository, after accepting the invitation that the commit service
 * sent it. `unknown`: GitHub did not answer, or this host has no agent account.
 */
export async function giveAgentAccess(
  deps: AppDeps,
  { owner, repo }: { owner: string; repo: string },
): Promise<RepositoryAccess['botWrite']> {
  const { botCanWrite, acceptBotInvitation } = deps.registry;
  if (!botCanWrite || !acceptBotInvitation) return 'unknown';
  const name = `${owner}/${repo}`;
  try {
    return (await botCanWrite(name)) || (await acceptBotInvitation(name)) ? 'ok' : 'missing';
  } catch (error) {
    deps.log({ event: 'import-agent-access-unknown', error: (error as Error).message });
    return 'unknown';
  }
}
