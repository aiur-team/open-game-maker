import { aiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { sourceError } from './incomplete-log.js';
import { listWorkers } from './list.js';

// The aiur half of a game's workers. With aiur off it is absent, never an outage: the tracker half still lists them.
export async function daemonWorkers(
  deps: AppDeps,
  gameId: string,
  repo: { owner: string; name: string },
  quietWithoutDaemon: boolean,
): Promise<{ workers: Awaited<ReturnType<typeof listWorkers>>; daemonUnavailable: boolean; daemonError?: string }> {
  if (aiurOff(deps)) return { workers: [], daemonUnavailable: false };
  try {
    const client = await deps.aiurClientForGame(gameId);
    const workpad = deps.registry.workerWorkpad;
    return {
      workers: await listWorkers(client, { workpad: workpad ? (ticket) => workpad(ticket, repo) : undefined }),
      daemonUnavailable: false,
    };
  } catch (error) {
    const missing = error instanceof HttpError && error.code === 'daemon_not_found' && quietWithoutDaemon;
    return { workers: [], daemonUnavailable: !missing, daemonError: sourceError(error) };
  }
}
