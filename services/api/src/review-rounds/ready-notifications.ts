import { eq, isNull } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { Notification as NotificationSchema, type Notification } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { listGameCommandRefs } from '../commands/list.js';
import type { GameRow } from '../games/games.js';
import { reviewRecipients } from '../games/review-admin.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { insertNotification } from '../notify/store.js';
import { isQaGame } from '../qa/state.js';
import { createCreatorEditRounds } from '../game-conversation/live-rounds.js';
import { latestPublishedPrototypeRound, latestRoundForTicket } from './store.js';
import { REVIEW_NOTIFICATION_COOLDOWN_MS } from './notification-cooldown.js';
import { isTaskRetired } from './task-links.js';
import { failureReason, scanBackoff } from './scan-failures.js';
import {
  checkReadyTickets,
  isNewCandidate,
  itemData,
  notificationHistory,
  readyItems,
  rotateChecks,
  type Candidate,
  type ReadyItem,
} from './ready-notification-history.js';

type CommandRef = { decision_id: string; version: number; ticket?: string | null };
type CanNotify = (gameId: string, ticket: string) => Promise<boolean>;

// Persist the item keys with the notification so a restart cannot notify the same open items again.
export function queueReadyNotifications(deps: AppDeps, candidates: readonly Candidate[], now: Date): Notification[] {
  return deps.db.transaction(() => {
    const { seenItems, lastNotified } = notificationHistory(deps);
    const batches = new Map<string, ReadyItem[]>();
    for (const candidate of candidates) {
      const itemKey = `${candidate.userId}\0${candidate.key}`;
      if (seenItems.has(itemKey)) continue;
      seenItems.add(itemKey);
      const ticketKey = `${candidate.userId}\0${candidate.ticketKey}`;
      const previous = lastNotified.get(ticketKey) ?? 0;
      if (now.getTime() - previous < REVIEW_NOTIFICATION_COOLDOWN_MS) continue;
      const batch = batches.get(candidate.userId) ?? [];
      batch.push({ key: candidate.key, ticketKey: candidate.ticketKey });
      batches.set(candidate.userId, batch);
    }
    return [...batches].map(([userId, batch]) =>
      insertNotification(
        deps.sqlite,
        {
          userId,
          kind: 'review.ready',
          title: 'Reviews are ready',
          body: 'New items are waiting for your review.',
          url: '/all',
          data: itemData({ deliveryPending: 1 }, batch),
        },
        { now },
      ),
    );
  });
}

function pendingNotifications(deps: AppDeps): { notification: Notification; data: Record<string, string | number> }[] {
  return deps.db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.kind, 'review.ready'))
    .all()
    .flatMap((row) => {
      try {
        const data = JSON.parse(row.dataJson ?? '{}') as Record<string, string | number>;
        if (data.deliveryPending !== 1) return [];
        const parsed = NotificationSchema.safeParse({
          id: row.id,
          userId: row.userId,
          kind: row.kind,
          title: row.title,
          body: row.body,
          ...(row.url === null ? {} : { url: row.url }),
          data,
          createdAt: row.createdAt,
          readAt: row.readAt,
        });
        return parsed.success ? [{ notification: parsed.data, data }] : [];
      } catch {
        return [];
      }
    });
}

function linkedRoundKeys(
  deps: AppDeps,
  commandsByGame: Map<string, readonly CommandRef[]>,
  games: readonly GameRow[],
): Set<string> {
  const current = new Set(
    [...commandsByGame].flatMap(([gameId, commands]) =>
      commands.map((command) => JSON.stringify([gameId, command.ticket, command.decision_id, command.version])),
    ),
  );
  const scopes = new Map<string, { repo: string; daemon: string }>();
  for (const game of games) {
    if (!commandsByGame.has(game.id) || !game.githubOwner || !game.githubRepo) continue;
    const daemon = daemonRowForGame(deps.db, game.id);
    if (daemon)
      scopes.set(game.id, { repo: `${game.githubOwner}/${game.githubRepo}`.toLowerCase(), daemon: daemon.slug });
  }
  const rounds = new Set<string>();
  for (const link of deps.db
    .select()
    .from(schema.reviewTaskLinks)
    .where(eq(schema.reviewTaskLinks.kind, 'round'))
    .all())
    if (
      scopes.get(link.gameId)?.repo === link.repo.toLowerCase() &&
      scopes.get(link.gameId)?.daemon === link.daemon &&
      current.has(JSON.stringify([link.gameId, link.ticket, link.commandId, link.commandVersion]))
    )
      rounds.add(JSON.stringify([link.gameId, link.itemId, link.ticket]));
  return rounds;
}

// Creator-edit rounds come from OGM's own creator ticket, which has no aiur Command to link (#2973).
const creatorEditRound = (track: string) => track.startsWith('creator-edit-');

function readyCandidates(
  deps: AppDeps,
  games: readonly GameRow[],
  commandsByGame: Map<string, readonly CommandRef[]>,
  linkedRounds: Set<string>,
  requireTicket: boolean,
): Candidate[] {
  const candidates: Candidate[] = [];
  const rounds = deps.db.select().from(schema.reviewRounds).where(isNull(schema.reviewRounds.verdict)).all();
  for (const game of games) {
    if (!game.ownerId) continue;
    const recipients = reviewRecipients(deps.db, game, deps.config.instanceOwnerId);
    const add = (item: Omit<Candidate, 'userId'>) => {
      for (const userId of recipients) candidates.push({ userId, ...item });
    };
    const latestTickets = new Map<string, string | undefined>();
    let publishedLoaded = false;
    let latestPublishedId: string | undefined;
    for (const round of rounds) {
      if (round.gameId !== game.id) continue;
      if (isTaskRetired(deps.db, game.id, 'round', round.id)) continue;
      if (!creatorEditRound(round.track) && !linkedRounds.has(JSON.stringify([game.id, round.id, round.ticket])))
        continue;
      let latestId: string | undefined;
      if (round.track === 'prototype-publish') {
        if (!publishedLoaded) {
          latestPublishedId = latestPublishedPrototypeRound(deps.db, game.id)?.id;
          publishedLoaded = true;
        }
        latestId = latestPublishedId;
      } else {
        if (!latestTickets.has(round.ticket)) {
          latestTickets.set(round.ticket, latestRoundForTicket(deps.db, game.id, round.ticket)?.id);
        }
        latestId = latestTickets.get(round.ticket);
      }
      if (latestId === round.id) {
        add({ key: `round:${game.id}:${round.id}`, ticketKey: `${game.id}:${round.ticket}` });
      }
    }
    for (const command of commandsByGame.get(game.id) ?? []) {
      if (requireTicket && !command.ticket) continue;
      add({
        key: `command:${game.id}:${command.decision_id}:${command.version}`,
        ticketKey: `${game.id}:${command.ticket ?? `command:${command.decision_id}`}`,
      });
    }
  }
  return candidates;
}

type PendingBatch = {
  notification: Notification;
  data: Record<string, string | number>;
  active: ReadyItem[];
  uncertain: ReadyItem[];
  stale: ReadyItem[];
};

function pendingBatches(
  deps: AppDeps,
  candidates: readonly Candidate[],
  commandsByGame: Map<string, readonly CommandRef[]>,
): PendingBatch[] {
  return pendingNotifications(deps).flatMap(({ notification, data }) => {
    const active = new Map(
      candidates.filter((item) => item.userId === notification.userId).map((item) => [item.key, item]),
    );
    const items = readyItems(data, active);
    if (!items) return [];
    const batch: PendingBatch = { notification, data, active: [], uncertain: [], stale: [] };
    for (const item of items) {
      if (active.get(item.key)?.ticketKey === item.ticketKey) batch.active.push(item);
      else if (commandsByGame.has(item.key.split(':')[1] ?? '')) batch.stale.push(item);
      else batch.uncertain.push(item);
    }
    return [batch];
  });
}

function persistBatch(deps: AppDeps, batch: PendingBatch, ready: ReadyItem[], remaining: ReadyItem[]): Notification {
  const { notification, data, stale } = batch;
  const updated = itemData(
    { ...data, ...(stale.length ? { discardedKeys: JSON.stringify(stale.map(({ key }) => key)) } : {}) },
    ready,
  );
  deps.db.transaction(() => {
    if (remaining.length)
      insertNotification(
        deps.sqlite,
        {
          userId: notification.userId,
          kind: 'review.ready',
          title: notification.title,
          body: notification.body,
          ...(notification.url ? { url: notification.url } : {}),
          data: itemData(data, remaining),
          readAt: notification.readAt,
        },
        { now: new Date(notification.createdAt) },
      );
    deps.db
      .update(schema.notifications)
      .set({ dataJson: JSON.stringify(updated) })
      .where(eq(schema.notifications.id, notification.id))
      .run();
  });
  return { ...notification, data: updated };
}

async function deliverBatch(
  deps: AppDeps,
  batch: PendingBatch,
  selected: Set<string>,
  check: CanNotify | undefined,
  deliver: (notification: Notification) => Promise<void>,
) {
  const tickets = [...new Set(batch.active.map(({ ticketKey }) => ticketKey))].filter((ticketKey) =>
    selected.has(`${batch.notification.id}\0${ticketKey}`),
  );
  const allowed = await checkReadyTickets(tickets, check);
  const ready = batch.active.filter(({ ticketKey }) => allowed.has(ticketKey));
  const remaining = [...batch.uncertain, ...batch.active.filter(({ ticketKey }) => !allowed.has(ticketKey))];
  if (!ready.length) {
    if (!remaining.length && batch.stale.length) {
      const notification = persistBatch(deps, batch, [], []);
      deps.db
        .update(schema.notifications)
        .set({ dataJson: JSON.stringify({ ...notification.data, deliveryPending: 0 }) })
        .where(eq(schema.notifications.id, notification.id))
        .run();
    }
    return;
  }
  const notification = persistBatch(deps, batch, ready, remaining);
  await deliver(notification);
  deps.db
    .update(schema.notifications)
    .set({ dataJson: JSON.stringify({ ...notification.data, deliveryPending: 0 }) })
    .where(eq(schema.notifications.id, notification.id))
    .run();
}

export function createReadyReviewNotifier(
  deps: AppDeps,
  options: {
    commands?: (game: GameRow) => Promise<readonly CommandRef[]>;
    canNotify?: CanNotify;
    deliver(notification: Notification): Promise<void>;
    now?: () => Date;
    raiseRounds?: () => Promise<boolean>;
  },
) {
  let running = false;
  const backoff = scanBackoff();
  let scanCursor = 0;
  let deliveryCursor = 0;
  const commands =
    options.commands ??
    (async (game: GameRow) => {
      if (
        options.canNotify &&
        !isQaGame(deps.db, game.id) &&
        (!game.githubOwner || !game.githubRepo || !daemonRowForGame(deps.db, game.id))
      )
        throw new Error('game_source_unavailable');
      let unavailable: Error | undefined;
      const result = await listGameCommandRefs(deps, game, (cause) => {
        unavailable ??= new Error('game_commands_unavailable', { cause });
      });
      if (unavailable) throw unavailable;
      return result;
    });
  const raiseRounds = options.raiseRounds ?? createCreatorEditRounds(deps);
  // Set when a new round lands during a pass that may have scanned before it.
  let repass = false;
  const notify = async (): Promise<void> => {
    if (running) return;
    running = true;
    repass = false;
    try {
      const games = deps.db.select().from(schema.games).all();
      const commandsByGame = new Map<string, readonly CommandRef[]>();
      for (const game of games) {
        const startedAt = options.now?.() ?? new Date();
        if (!game.ownerId || backoff.waiting(game.id, startedAt)) continue;
        try {
          commandsByGame.set(game.id, await commands(game));
          backoff.succeeded(game.id);
        } catch (error) {
          backoff.failed(game.id, startedAt);
          const { name, cause } = error as Error;
          const reason = failureReason(cause ?? error);
          deps.log({ event: 'review_ready_scan_error', gameId: game.id, error: name, reason });
        }
      }
      const linkedRounds = linkedRoundKeys(deps, commandsByGame, games);
      const time = options.now?.() ?? new Date();
      const candidates = readyCandidates(deps, games, commandsByGame, linkedRounds, Boolean(options.canNotify));
      const history = notificationHistory(deps);
      const newItems = candidates.filter((item) => isNewCandidate(history, item, time));
      const scanTickets = [...new Set(newItems.map(({ ticketKey }) => ticketKey))];
      const scan = options.canNotify ? rotateChecks(scanTickets, scanCursor) : { selected: scanTickets, next: 0 };
      scanCursor = scan.next;
      const allowed = await checkReadyTickets(scan.selected, options.canNotify);
      queueReadyNotifications(
        deps,
        newItems.filter(({ ticketKey }) => allowed.has(ticketKey)),
        time,
      );
      const batches = pendingBatches(deps, candidates, commandsByGame);
      const deliveryTickets = batches.flatMap(({ notification, active }) =>
        [...new Set(active.map(({ ticketKey }) => ticketKey))].map((ticketKey) => `${notification.id}\0${ticketKey}`),
      );
      const selected = options.canNotify
        ? rotateChecks(deliveryTickets, deliveryCursor)
        : { selected: deliveryTickets, next: 0 };
      deliveryCursor = selected.next;
      const selectedTickets = new Set(selected.selected);
      for (const batch of batches) {
        try {
          await deliverBatch(deps, batch, selectedTickets, options.canNotify, options.deliver);
        } catch (error) {
          deps.log({ event: 'review_ready_delivery_error', error: (error as Error).name });
        }
      }
    } finally {
      running = false;
    }
    if (repass) await notify();
  };
  // A still capture can take minutes: raise creator-edit rounds beside the scan, then push as soon as one is posted.
  return async () => {
    void raiseRounds()
      .then((posted) => {
        if (!posted) return;
        repass = true;
        return notify();
      })
      .catch((error: unknown) => deps.log({ event: 'creator_edit_rounds_error', error: (error as Error).name }));
    await notify();
  };
}

export function startReadyReviewNotifier(notify: () => Promise<void>, intervalMs: number, log: AppDeps['log']) {
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (pending) return;
    pending = Promise.resolve()
      .then(notify)
      .catch((error: unknown) => {
        log({ event: 'review_ready_scan_error', error: (error as Error).name, reason: failureReason(error) });
      })
      .finally(() => {
        pending = undefined;
      });
  }, intervalMs);
  timer.unref();
  return {
    stop: () => clearInterval(timer),
    idle: async () => {
      await pending;
    },
  };
}
