import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { belongsToGame, ticketScope } from '../worker-progress/scope.js';

const discoveryInFlight = new Set<string>();

export async function withDiscoveryLease<T>(principal: string, read: () => Promise<T>): Promise<T> {
  if (discoveryInFlight.has(principal)) throw new HttpError(429, 'build_order_busy');
  discoveryInFlight.add(principal);
  try {
    return await read();
  } finally {
    discoveryInFlight.delete(principal);
  }
}

// Wait for every in-flight read before releasing the principal's lease.
export async function settleDiscoveryBatch<T>(reads: Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(reads);
  if (results.some((result) => result.status === 'rejected')) throw new HttpError(503, 'build_order_unavailable');
  return results.map((result) => (result as PromiseFulfilledResult<T>).value);
}

export async function gameBuildOrderTickets(deps: AppDeps, game: GameRow) {
  if (!game.slug || !game.githubOwner || !game.githubRepo || !deps.registry.trackerTickets)
    throw new HttpError(503, 'ticket_scope_unavailable');
  const repo = { owner: game.githubOwner, name: game.githubRepo };
  const snapshots = await Promise.all([
    deps.registry.trackerTickets(repo, 'open'),
    deps.registry.trackerTickets(repo, 'closed'),
  ]);
  if (snapshots.some((snapshot) => snapshot.stale)) throw new HttpError(503, 'ticket_scope_unavailable');
  const scope = ticketScope(deps.db, game.id, game.slug, `${repo.owner}/${repo.name}`);
  return snapshots.flatMap((snapshot) => snapshot.tickets).filter((ticket) => belongsToGame(ticket, scope));
}

// Aiur grants a feature, while OGM authorizes games. Check every member before
// returning any metadata: a shared feature must never cross game boundaries.
export function requireGameBuildOrder(
  document: unknown,
  feature: string,
  ownsTicket: (ticket: string) => boolean,
  repository: string,
): void {
  if (!document || typeof document !== 'object' || !('tickets' in document) || !Array.isArray(document.tickets))
    throw new HttpError(503, 'build_order_unavailable');
  const tickets: unknown[] = document.tickets;
  if (
    tickets.length === 0 ||
    tickets.some((ticket) => {
      if (!ticket || typeof ticket !== 'object' || !('number' in ticket) || !Number.isSafeInteger(ticket.number))
        return true;
      return !('feature' in ticket) || ticket.feature !== feature || !ownsTicket(String(ticket.number));
    })
  )
    throw new HttpError(404, 'build_order_not_found');
  if (!('repository' in document) || typeof document.repository !== 'string')
    throw new HttpError(503, 'build_order_unavailable');
  if (document.repository.toLowerCase() !== repository.toLowerCase()) throw new HttpError(404, 'build_order_not_found');
}
