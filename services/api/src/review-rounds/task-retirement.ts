import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { readPreviewTaskRefs } from '../previews/task-reader.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { isQaGame, isQaReviewTicket } from '../qa/state.js';
import { isTaskRetired } from './task-links.js';
import { latestPublishedPrototypeRound, type ReviewRound } from './store.js';
import { readTaskSource } from './task-provenance.js';

type Repo = { owner: string; name: string };
type Item = { gameId: string; kind: 'round' | 'preview'; itemId: string; repo: string; ticket: string };

function repoForSource(deps: AppDeps, source: string): Repo | undefined {
  if (source.startsWith('game:')) {
    const game = deps.db
      .select()
      .from(schema.games)
      .where(eq(schema.games.id, source.slice(5)))
      .get();
    return game?.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
  }
  if (source === 'core:core')
    return deps.registry.coreAiurClients.find((entry) => entry.id === 'core')?.repo ?? deps.config.coreRepo;
  if (source === 'core:pc')
    return deps.registry.coreAiurClients.find((entry) => entry.id === 'pc')?.repo ?? deps.config.pcCoreRepo;
  return undefined;
}

// Absence or a stale tracker never proves a ticket is closed, and never authorizes a worker message.
export async function ticketOpenForDelivery(deps: AppDeps, source: string, ticket: string): Promise<boolean> {
  if (source.startsWith('game:') && isQaReviewTicket(ticket) && isQaGame(deps.db, source.slice(5))) return true;
  const repo = repoForSource(deps, source);
  if (!repo || !deps.registry.trackerTicket) return false;
  const item = await deps.registry.trackerTicket(repo, ticket, { fresh: true }).catch(() => null);
  return Boolean(item && item.ticket === ticket && !item.closedAt);
}

export async function ticketOpenForReminder(deps: AppDeps, source: string, ticket: string): Promise<boolean> {
  return ticketOpenForDelivery(deps, source, ticket);
}

function retire(
  deps: AppDeps,
  item: Item,
  at: string,
  reason: 'ticket_closed' | 'command_finished' | 'superseded' = 'ticket_closed',
) {
  deps.db
    .insert(schema.reviewTaskRetirements)
    .values({
      id: randomUUID(),
      ...item,
      reason,
      retiredAt: at,
    })
    .onConflictDoNothing()
    .run();
}

async function retireFinishedCommands(deps: AppDeps, gameId: string, repo: string, open: Set<string>, at: string) {
  const daemon = daemonRowForGame(deps.db, gameId);
  if (!daemon) return;
  const allLinks = deps.db.select().from(schema.reviewTaskLinks).where(eq(schema.reviewTaskLinks.gameId, gameId)).all();
  const links = allLinks.filter((link) => link.repo === repo && link.daemon === daemon.slug && open.has(link.ticket));
  const groups = new Map<string, typeof links>();
  for (const link of links) {
    const key = JSON.stringify([link.kind, link.itemId]);
    const group = groups.get(key) ?? [];
    group.push(link);
    groups.set(key, group);
  }
  const reads = new Map<string, Promise<import('@ogm/aiur-client').Decision | null>>();
  const client = await deps.aiurClientForGame(gameId).catch(() => null);
  if (!client) return;
  for (const group of groups.values()) {
    const link = group[0]!;
    if (
      allLinks.some(
        (other) =>
          other.kind === link.kind &&
          other.itemId === link.itemId &&
          (other.repo !== repo || other.ticket !== link.ticket),
      )
    )
      continue;
    if (isTaskRetired(deps.db, gameId, link.kind, link.itemId)) continue;
    let allFinished = true;
    for (const candidate of group) {
      let read = reads.get(candidate.commandId);
      if (!read) {
        read = client.decision(candidate.commandId).catch(() => null);
        reads.set(candidate.commandId, read);
      }
      const decision = await read;
      if (
        !decision ||
        decision.decision_id !== candidate.commandId ||
        decision.ticket.identifier !== candidate.ticket ||
        (!decision.answer &&
          !decision.active_answer &&
          !['answered', 'decided', 'acknowledged', 'resolved', 'moot', 'expired', 'dismissed', 'cancelled'].includes(
            decision.decision_status,
          ))
      ) {
        allFinished = false;
        break;
      }
    }
    if (allFinished)
      retire(deps, { gameId, kind: link.kind, itemId: link.itemId, repo, ticket: link.ticket }, at, 'command_finished');
  }
}

async function restoreIfOpen(deps: AppDeps, item: typeof schema.reviewTaskRetirements.$inferSelect, at: string) {
  const links = deps.db
    .select()
    .from(schema.reviewTaskLinks)
    .where(
      and(
        eq(schema.reviewTaskLinks.gameId, item.gameId),
        eq(schema.reviewTaskLinks.kind, item.kind),
        eq(schema.reviewTaskLinks.itemId, item.itemId),
      ),
    )
    .all();
  if (links.some((link) => link.repo !== item.repo || link.ticket !== item.ticket)) return;
  const daemon = daemonRowForGame(deps.db, item.gameId);
  if (!daemon) return;
  try {
    const client = await deps.aiurClientForGame(item.gameId);
    let anyOpen = false;
    for (const link of links.filter((candidate) => candidate.daemon === daemon.slug)) {
      const decision = await client.decision(link.commandId).catch(() => null);
      if (
        decision?.decision_id === link.commandId &&
        decision.ticket.identifier === item.ticket &&
        ['open', 'pending', 'deferred'].includes(decision.decision_status) &&
        !decision.answer &&
        !decision.active_answer
      ) {
        anyOpen = true;
        break;
      }
    }
    if (!anyOpen) return;
    // The snapshot may predate a slow daemon read; never restore from stale open state.
    if (!(await ticketOpenForDelivery(deps, `game:${item.gameId}`, item.ticket))) return;
    deps.db
      .update(schema.reviewTaskRetirements)
      .set({ restoredAt: at })
      .where(and(eq(schema.reviewTaskRetirements.id, item.id), isNull(schema.reviewTaskRetirements.restoredAt)))
      .run();
  } catch {
    /* Keep the retirement until the original Command can be verified. */
  }
}

// Limit simultaneous tracker and daemon work; one failed game does not block another.
async function forEachBounded<T>(items: readonly T[], run: (item: T) => Promise<void>, deps: AppDeps): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(items.length, 4) }, async () => {
      while (next < items.length) {
        const item = items[next++]!;
        try {
          await run(item);
        } catch (error) {
          deps.log({ event: 'task_retirement_game_error', error: (error as Error).name });
        }
      }
    }),
  );
}

type VerifiedGame = { gameId: string; repo: string; open: Set<string> };
type SweepGame = {
  gameId: string;
  repo: Repo;
  repoName: string;
  rounds: ReviewRound[];
  candidates: Item[];
  belongs: (kind: Item['kind'], itemId: string, ticket: string) => boolean;
};
type SweepRepo = { repo: Repo; repoName: string; games: SweepGame[] };

const LOOKUPS_PER_REPO = 10;
const TRACKER_WAIT_MS = 5_000;
const cursors = new WeakMap<AppDeps, Map<string, number>>();

// Bound a slow source without letting a late response mutate the sweep's state.
function boundedRead<T>(read: () => Promise<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), TRACKER_WAIT_MS);
    void Promise.resolve()
      .then(read)
      .then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        () => {
          clearTimeout(timer);
          resolve(null);
        },
      );
  });
}

async function collectGame(deps: AppDeps, game: typeof schema.games.$inferSelect): Promise<SweepGame | null> {
  if (!game.githubOwner || !game.githubRepo) return null;
  const repo = { owner: game.githubOwner, name: game.githubRepo };
  const repoName = `${repo.owner}/${repo.name}`.toLowerCase();
  const rounds = deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.gameId, game.id)).all();
  const links = deps.db.select().from(schema.reviewTaskLinks).where(eq(schema.reviewTaskLinks.gameId, game.id)).all();
  const retired = deps.db
    .select()
    .from(schema.reviewTaskRetirements)
    .where(and(eq(schema.reviewTaskRetirements.gameId, game.id), isNull(schema.reviewTaskRetirements.restoredAt)))
    .all();
  const retiredKeys = new Set(retired.map((item) => JSON.stringify([item.kind, item.itemId])));
  const hidden = new Set(
    [
      ...deps.db.select({ id: schema.reviewDismissals.roundId }).from(schema.reviewDismissals).all(),
      ...deps.db.select({ id: schema.olderReviewFeedback.roundId }).from(schema.olderReviewFeedback).all(),
    ].map(({ id }) => id),
  );
  const dismissedPreviews = new Set(
    deps.db
      .select({ id: schema.previewDismissals.buildId })
      .from(schema.previewDismissals)
      .where(eq(schema.previewDismissals.gameId, game.id))
      .all()
      .map(({ id }) => id),
  );
  const provenance = new Map<string, Set<string>>();
  for (const link of links) {
    const key = JSON.stringify([link.kind, link.itemId]);
    const sources = provenance.get(key) ?? new Set<string>();
    sources.add(JSON.stringify([link.repo, link.ticket]));
    provenance.set(key, sources);
  }
  const belongs = (kind: Item['kind'], itemId: string, ticket: string) => {
    const sources = new Set(provenance.get(JSON.stringify([kind, itemId])) ?? []);
    const recorded = readTaskSource(deps.db, game.id, kind, itemId);
    if (recorded) sources.add(JSON.stringify([recorded.repo, recorded.ticket]));
    return sources.size === 1 && sources.has(JSON.stringify([repoName, ticket]));
  };
  const candidates: Item[] = [];
  const add = (kind: Item['kind'], itemId: string, ticket: string) => {
    if (!retiredKeys.has(JSON.stringify([kind, itemId])) && belongs(kind, itemId, ticket))
      candidates.push({ gameId: game.id, kind, itemId, repo: repoName, ticket });
  };
  for (const round of rounds) if (!round.verdict && !hidden.has(round.id)) add('round', round.id, round.ticket);
  try {
    for (const preview of await readPreviewTaskRefs(deps, game.id))
      if (!dismissedPreviews.has(preview.buildId)) add('preview', preview.buildId, preview.ticket);
  } catch (error) {
    deps.log({ event: 'task_preview_scan_failed', gameId: game.id, error: (error as Error).name });
  }
  const needsLinks = links.some((link) => !retiredKeys.has(JSON.stringify([link.kind, link.itemId])));
  if (!candidates.length && !needsLinks && !retired.some((item) => item.reason !== 'superseded')) return null;
  return { gameId: game.id, repo, repoName, rounds, candidates, belongs };
}

function selectTickets(deps: AppDeps, repo: string, candidates: string[]): string[] {
  if (!candidates.length) return [];
  let byRepo = cursors.get(deps);
  if (!byRepo) {
    byRepo = new Map();
    cursors.set(deps, byRepo);
  }
  const start = (byRepo.get(repo) ?? 0) % candidates.length;
  const count = Math.min(LOOKUPS_PER_REPO, candidates.length);
  byRepo.set(repo, start + count);
  return Array.from({ length: count }, (_, index) => candidates[(start + index) % candidates.length]!);
}

async function reconcileRepo(deps: AppDeps, group: SweepRepo, at: string): Promise<VerifiedGame[]> {
  const snapshot = await boundedRead(() => deps.registry.trackerTickets!(group.repo, 'open'));
  if (!snapshot || snapshot.stale) return [];
  const open = new Set(snapshot.tickets.filter((ticket) => !ticket.closedAt).map((ticket) => ticket.ticket));
  const missing = [...new Set(group.games.flatMap((game) => game.candidates.map((item) => item.ticket)))]
    .filter((ticket) => !open.has(ticket))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
  const selected = deps.registry.trackerTicket ? selectTickets(deps, group.repoName, missing) : [];
  const closed = new Set<string>();
  await Promise.all(
    selected.map(async (ticket) => {
      const detail = await boundedRead(() =>
        deps.registry.trackerTicket!(group.repo, ticket, { fresh: true, includeClosed: true }),
      );
      if (detail?.ticket === ticket && detail.closedAt && Number.isFinite(Date.parse(detail.closedAt)))
        closed.add(ticket);
    }),
  );
  for (const game of group.games) {
    for (const item of game.candidates) if (closed.has(item.ticket)) retire(deps, item, at);
    const latest = latestPublishedPrototypeRound(deps.db, game.gameId);
    for (const round of game.rounds)
      if (
        round.track === 'prototype-publish' &&
        round.id !== latest?.id &&
        open.has(round.ticket) &&
        game.belongs('round', round.id, round.ticket)
      )
        retire(
          deps,
          { gameId: game.gameId, kind: 'round', itemId: round.id, repo: group.repoName, ticket: round.ticket },
          at,
          'superseded',
        );
  }
  return group.games.map(({ gameId }) => ({ gameId, repo: group.repoName, open }));
}

// Read a shared open snapshot and at most ten explicit absent-ticket details per repository and pass.
async function retireClosedTickets(deps: AppDeps, at: string): Promise<VerifiedGame[]> {
  if (!deps.registry.trackerTickets) return [];
  const groups = new Map<string, SweepRepo>();
  await forEachBounded(
    deps.db.select().from(schema.games).all(),
    async (game) => {
      const collected = await collectGame(deps, game);
      if (!collected) return;
      const group = groups.get(collected.repoName) ?? { repo: collected.repo, repoName: collected.repoName, games: [] };
      group.games.push(collected);
      groups.set(collected.repoName, group);
    },
    deps,
  );
  const verified: VerifiedGame[] = [];
  await forEachBounded(
    [...groups.values()],
    async (group) => {
      verified.push(...(await reconcileRepo(deps, group, at)));
    },
    deps,
  );
  return verified;
}

async function reconcileLinkedCommands(deps: AppDeps, verified: VerifiedGame[], at: string): Promise<void> {
  await forEachBounded(
    verified,
    async ({ gameId, repo, open }) => {
      await retireFinishedCommands(deps, gameId, repo, open, at);
      const retired = deps.db
        .select()
        .from(schema.reviewTaskRetirements)
        .where(
          and(
            eq(schema.reviewTaskRetirements.gameId, gameId),
            eq(schema.reviewTaskRetirements.repo, repo),
            isNull(schema.reviewTaskRetirements.restoredAt),
          ),
        )
        .all();
      for (const item of retired.filter((row) => row.reason !== 'superseded' && open.has(row.ticket)))
        await restoreIfOpen(deps, item, at);
    },
    deps,
  );
}

export async function reconcileTaskRetirements(deps: AppDeps, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await reconcileLinkedCommands(deps, await retireClosedTickets(deps, at), at);
}

export function startTaskRetirementSweep(deps: AppDeps): () => void {
  let closing = false;
  let linking = false;
  const tick = () => {
    if (closing) return;
    closing = true;
    const at = new Date().toISOString();
    void retireClosedTickets(deps, at)
      .then((verified) => {
        if (linking) return;
        linking = true;
        void reconcileLinkedCommands(deps, verified, at)
          .catch((error: unknown) => deps.log({ event: 'task_retirement_link_error', error: (error as Error).name }))
          .finally(() => {
            linking = false;
          });
      })
      .catch((error: unknown) => deps.log({ event: 'task_retirement_error', error: (error as Error).name }))
      .finally(() => {
        closing = false;
      });
  };
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
