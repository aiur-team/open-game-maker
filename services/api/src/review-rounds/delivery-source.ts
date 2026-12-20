import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { ticketOpenForDelivery, ticketOpenForReminder } from './task-retirement.js';
import { workTicket } from './work-verdicts.js';

export const reviewDeliveryGuards = (deps: AppDeps) => ({
  // App-filed tickets hear their verdicts through the work runner (work-verdicts.ts), never a daemon (#3432).
  mayDeliver: async (source: string, ticket: string) =>
    !(source.startsWith('game:') && workTicket(deps.db, source.slice('game:'.length), ticket)) &&
    (await ticketOpenForDelivery(deps, source, ticket)),
  mayRemind: (source: string, ticket: string) => ticketOpenForReminder(deps, source, ticket),
  sourceMatches: (source: string, repo: string, daemon: string) => deliverySourceMatches(deps, source, repo, daemon),
});

export function deliverySourceMatches(deps: AppDeps, source: string, repo: string, daemon: string): boolean {
  if (source.startsWith('game:')) {
    const game = deps.db
      .select()
      .from(schema.games)
      .where(eq(schema.games.id, source.slice(5)))
      .get();
    if (!game?.githubOwner || !game.githubRepo) return false;
    const bound = daemonRowForGame(deps.db, game.id);
    return (
      `${game.githubOwner}/${game.githubRepo}`.toLowerCase() === repo &&
      bound?.slug === daemon &&
      bound.repo.toLowerCase() === repo
    );
  }
  if (source !== 'core:core' && source !== 'core:pc') return false;
  const id = source.slice(5);
  const configured =
    deps.registry.coreAiurClients.find((entry) => entry.id === id)?.repo ??
    (id === 'core' ? deps.config.coreRepo : deps.config.pcCoreRepo);
  return Boolean(id === daemon && configured && `${configured.owner}/${configured.name}`.toLowerCase() === repo);
}
