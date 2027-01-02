import type { Decision } from '@ogm/aiur-client';
import type { GameCommand, Principal } from '@ogm/contracts';
import { aiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { withPhases } from '../commands/advance.js';
import { optionMediaFromAiur } from '../commands/aiur-media.js';
import { toGameCommand } from '../commands/aiur.js';
import { coreTicketFilter } from '../commands/core-scope.js';
import { withPlayedGames } from '../commands/played-game.js';
import { inboxDismissals } from '../commands/dismissals.js';
import { isForCreator } from '../job-commands/correlate.js';

export type CoreEntry = {
  id: 'core' | 'pc';
  client: import('@ogm/aiur-client').AiurClient;
  repo?: { owner: string; name: string };
};
export type CoreCommand = GameCommand & { source: 'core'; daemon: 'core' | 'pc' };

export function coreEntries(deps: AppDeps): CoreEntry[] {
  if (aiurOff(deps)) return [];
  return deps.registry.coreAiurClients.length
    ? deps.registry.coreAiurClients
    : deps.registry.coreAiurClient
      ? [{ id: 'core', client: deps.registry.coreAiurClient, repo: deps.config.coreRepo }]
      : [];
}

export function openCoreDecision(decision: Decision): boolean {
  return (
    isForCreator(decision) &&
    ['open', 'pending', 'deferred'].includes(decision.decision_status) &&
    !decision.answer &&
    !decision.active_answer
  );
}

export async function listCoreCommands(
  deps: AppDeps,
  entries: CoreEntry[],
  viewer: Extract<Principal, { kind: 'user' }>,
  origin?: string,
  allowPartial = false,
) {
  const hasCore = entries.some(({ id }) => id === 'core');
  if (!hasCore && !allowPartial) throw new HttpError(503, 'core_daemon_unavailable');
  /* Switched off, aiur has no tasks. Nothing failed to load, so the list is complete without them. */
  let unavailable = !hasCore && !aiurOff(deps);
  const requests = entries.map(async ({ id, client, repo }) => {
    let allowed: (ticket: string) => boolean;
    try {
      allowed = await coreTicketFilter(deps, repo);
    } catch {
      unavailable = true;
      return [];
    }
    let decisions: Decision[];
    try {
      decisions = await client.decisions({}, AbortSignal.timeout(5000));
    } catch {
      if (id === 'core' && !allowPartial) throw new HttpError(502, 'core_daemon_unavailable');
      unavailable = true;
      return [];
    }
    const commands = await Promise.all(
      decisions
        .filter((decision) => openCoreDecision(decision) && allowed(decision.ticket.identifier))
        .map(async (decision) => {
          const command = toGameCommand(
            decision,
            await optionMediaFromAiur(
              deps,
              client,
              decision,
              (hash) => reviewMediaUrl(deps, 'core', hash, origin),
              repo ? { ...repo, ticket: decision.ticket.identifier } : undefined,
            ),
          );
          return command ? { ...withPlayedGames(deps, command, viewer), source: 'core' as const, daemon: id } : null;
        }),
    );
    return withPhases(
      deps,
      repo,
      commands.filter((command) => command !== null),
    );
  });
  const batches = allowPartial
    ? (await Promise.allSettled(requests)).flatMap((result) => {
        if (result.status === 'fulfilled') return [result.value];
        unavailable = true;
        return [];
      })
    : await Promise.all(requests);
  const hidden = new Set(
    inboxDismissals(deps.db).flatMap((item) =>
      item.commands.map((command) => JSON.stringify([item.source, command.id, command.version])),
    ),
  );
  const allCommands = batches.flat();
  const commands = allCommands.filter(
    (command) => !hidden.has(JSON.stringify([`core:${command.daemon}`, command.decision_id, command.version])),
  );
  return { commands, allCommands, unavailable };
}
