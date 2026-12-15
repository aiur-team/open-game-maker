import { useEffect } from 'react';

import { api, sse } from '../api/client';
import { ASSET_UPDATES_READ, notifyState, pushReportNotice, pushToast, pushUpdate, setUpdateOwner } from './slice';

// One SSE connection for the whole app, shared by every screen that shows the feed. EventSource reconnects by itself
// after a dropped connection; a stream that never opens (OGM-016 not merged, signed out) gets at most five open
// attempts (four retries) with backoff and is then left closed.
const EVENTS = [
  'build.done',
  'job.started',
  'intake.report',
  'review.reminder',
  'review.ready',
  'energy.reminder',
  'report.needs_info',
  'asset.update',
] as const;
type NotificationKind = Exclude<(typeof EVENTS)[number], 'asset.update'>;
type NotificationListener = (kind: NotificationKind, event: MessageEvent<string>) => void;
const MAX_FAILED_OPENS = 5;

let users = 0;
let source: EventSource | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let failedOpens = 0;
const listeners = new Map<NotificationListener, number>();
const seenReminders = new Set<string>();
const seenAssets = new Set<string>();
const seenPlayableBuilds = new Set<string>();
let noticeOwner: string | undefined;

// Inbox notices shown once per id and marked read: review reminders, ready rounds, Remind me at a reset (#2255).
function showReview(message: MessageEvent<string>, kind: 'review.reminder' | 'review.ready' | 'energy.reminder'): void {
  let id: unknown;
  try {
    id = (JSON.parse(message.data) as { id?: unknown }).id;
  } catch {
    /* Ignore malformed IDs. */
  }
  if (typeof id === 'string') {
    if (seenReminders.has(id)) return;
    seenReminders.add(id);
    void api(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }).catch(() =>
      seenReminders.delete(id as string),
    );
  }
  pushUpdate(updateText(message), updateGame(message));
  for (const listener of listeners.keys()) listener(kind, message);
}

function showReport(message: MessageEvent<string>): void {
  try {
    const item = JSON.parse(message.data) as {
      id?: unknown;
      userId?: unknown;
      data?: { excerpt?: unknown; reportId?: unknown };
    };
    if (!noticeOwner || item.userId !== noticeOwner || notifyState().updateOwner !== noticeOwner) return;
    if (typeof item.id !== 'string' || !item.id) return;
    const excerpt = typeof item.data?.excerpt === 'string' ? item.data.excerpt : '';
    const reportId = typeof item.data?.reportId === 'string' ? item.data.reportId : undefined;
    pushReportNotice(item.id, `${updateText(message)}${excerpt ? ` “${excerpt}”` : ''}`, reportId);
    for (const listener of listeners.keys()) listener('report.needs_info', message);
  } catch {
    // Ignore malformed notifications.
  }
}

export function subscribeNotification(listener: NotificationListener): () => void {
  listeners.set(listener, (listeners.get(listener) ?? 0) + 1);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const subscriberCount = listeners.get(listener) ?? 0;
    if (subscriberCount <= 1) listeners.delete(listener);
    else listeners.set(listener, subscriberCount - 1);
  };
}

export function useNotificationFeed(owner?: string): void {
  useEffect(() => {
    if (users++ === 0) {
      setUpdateOwner(owner);
      if (noticeOwner !== owner) {
        seenAssets.clear();
        seenPlayableBuilds.clear();
        noticeOwner = owner;
      }
      seenReminders.clear();
      window.addEventListener(ASSET_UPDATES_READ, refreshAssetUpdates);
      open();
    }
    return () => {
      if (--users === 0) {
        window.removeEventListener(ASSET_UPDATES_READ, refreshAssetUpdates);
        close();
      }
    };
  }, [owner]);
}

function open(): void {
  const es = (source = sse('/notifications/stream'));
  loadUnread('report.needs_info', es);
  es.onopen = () => {
    failedOpens = 0;
    for (const kind of [
      'review.reminder',
      'review.ready',
      'energy.reminder',
      'report.needs_info',
      'asset.update',
    ] as const) {
      loadUnread(kind, es);
    }
  };
  for (const name of EVENTS) {
    es.addEventListener(name, (event) => {
      if (source !== es) return;
      const message = event as MessageEvent<string>;
      if (name === 'asset.update') {
        showAsset(message);
        return;
      }
      if (name === 'report.needs_info') {
        showReport(message);
        return;
      }
      if (name === 'review.reminder' || name === 'review.ready' || name === 'energy.reminder') {
        showReview(message, name);
        return;
      }
      const gameId = name === 'build.done' ? showPlayableBuild(message) : undefined;
      pushUpdate(updateText(message), gameId ?? updateGame(message));
      for (const listener of listeners.keys()) listener(name, message);
    });
  }
  es.onerror = () => {
    if (es.readyState !== EventSource.CLOSED) return;
    source = null;
    if (++failedOpens >= MAX_FAILED_OPENS) return;
    retry = setTimeout(
      () => {
        if (users > 0 && !source) open();
      },
      1000 * 2 ** failedOpens,
    );
  };
}

function refreshAssetUpdates(): void {
  if (source) loadUnread('asset.update', source);
}

function loadUnread(
  kind: 'review.reminder' | 'review.ready' | 'energy.reminder' | 'report.needs_info' | 'asset.update',
  es: EventSource,
): void {
  void api<Array<{ id: string; kind: string; title: string; body: string }>>(
    `/notifications?unread=1&kind=${kind}&limit=100`,
  )
    .then((items) => {
      if (source !== es) return;
      for (const item of items) {
        if (item.kind !== kind) continue;
        const event = new MessageEvent(kind, { data: JSON.stringify(item) });
        if (kind === 'asset.update') showAsset(event);
        else if (kind === 'report.needs_info') showReport(event);
        else showReview(event, kind);
      }
    })
    .catch(() => {});
}

function close(): void {
  clearTimeout(retry);
  source?.close();
  source = null;
  failedOpens = 0;
}

function updateText(event: MessageEvent<string>): string {
  try {
    const data = JSON.parse(event.data) as { title?: unknown; body?: unknown };
    const text = [data.title, data.body]
      .filter((value): value is string => typeof value === 'string' && Boolean(value))
      .join(' — ');
    if (text) return text;
  } catch {
    // Plain text payload.
  }
  return event.data;
}

function updateGame(event: MessageEvent<string>): string | undefined {
  try {
    const gameId = (JSON.parse(event.data) as { data?: { gameId?: unknown } }).data?.gameId;
    return typeof gameId === 'string' ? gameId : undefined;
  } catch {
    return undefined;
  }
}

function showPlayableBuild(event: MessageEvent<string>): string | undefined {
  try {
    const { id, body, data } = JSON.parse(event.data) as {
      id?: unknown;
      body?: unknown;
      data?: { gameId?: unknown; ok?: unknown; firstPlayableGameId?: unknown };
    };
    const gameId = data?.firstPlayableGameId ?? (data?.ok === 1 ? data.gameId : undefined);
    if (typeof gameId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(gameId)) return undefined;
    // Stored notifications can be delivered again when web push is retried.
    if (typeof id === 'string' && id) {
      if (seenPlayableBuilds.has(id)) return gameId;
      seenPlayableBuilds.add(id);
    }
    const title = typeof body === 'string' ? body.trim() : '';
    if (title && title !== gameId) pushToast(`${title} is ready to try`, { gameId, title });
    else pushToast('Your build is ready to try', { gameId, title: 'game' });
    return gameId;
  } catch {
    return undefined;
  }
}

function showAsset(event: MessageEvent<string>): void {
  try {
    const item = JSON.parse(event.data) as {
      id?: unknown;
      title?: unknown;
      body?: unknown;
      data?: { text?: unknown; storeUrl?: unknown };
    };
    if (typeof item.id !== 'string' || typeof item.data?.text !== 'string' || typeof item.data.storeUrl !== 'string')
      return;
    const url = new URL(item.data.storeUrl);
    if (url.protocol !== 'https:') return;
    if (seenAssets.has(item.id)) return;
    seenAssets.add(item.id);
    pushUpdate(updateText(event), undefined, { noticeId: item.id, text: item.data.text, storeUrl: url.toString() });
  } catch {
    /* Ignore malformed notifications. */
  }
}
