import { apiUrl } from '../api/origin';
import { useHostStore } from '../../app/store';

export type Toast = {
  id: number;
  text: string;
  play?: { gameId: string; title: string };
  report?: { noticeId: string; reportId?: string };
};
export type AssetUpdate = { noticeId: string; text: string; storeUrl: string };
export const ASSET_UPDATES_READ = 'ogm:asset-updates-read';
export type Update = Pick<Toast, 'id' | 'text'> & { gameId?: string; asset?: AssetUpdate };
export type NotifySlice = {
  denied: boolean;
  toasts: Toast[];
  updates: Update[];
  unreadUpdates: number;
  updateOwner: string | undefined;
};

useHostStore.getState().registerSlice<NotifySlice>('notify', () => ({
  denied: false,
  toasts: [],
  updates: [],
  unreadUpdates: 0,
  updateOwner: undefined,
}));

const read = () => useHostStore.getState().slices.notify as NotifySlice;
const write = (patch: Partial<NotifySlice>) =>
  useHostStore.setState((s) => ({
    slices: { ...s.slices, notify: { ...(s.slices.notify as NotifySlice), ...patch } },
  }));

let nextId = 1;
let ownerEpoch = 0;
const acknowledgedReports = new Set<string>();
export const notifyState = read;
export const useNotify = <T>(pick: (s: NotifySlice) => T) => useHostStore((s) => pick(s.slices.notify as NotifySlice));
export const setDenied = (denied: boolean) => write({ denied });
export function pushToast(text: string, play?: Toast['play']): void {
  const { toasts } = read();
  if (play && toasts.some((toast) => toast.play?.gameId === play.gameId)) return;
  write({ toasts: [...toasts, { id: nextId++, text, ...(play && { play }) }] });
}
export function pushReportNotice(noticeId: string, text: string, reportId?: string): void {
  const { toasts } = read();
  if (acknowledgedReports.has(noticeId) || toasts.some((toast) => toast.report?.noticeId === noticeId)) return;
  write({ toasts: [...toasts, { id: nextId++, text, report: { noticeId, ...(reportId ? { reportId } : {}) } }] });
}
export function acknowledgeReportNotice(noticeId: string, toastId: number, owner: string | undefined): void {
  if (read().updateOwner !== owner) return;
  acknowledgedReports.add(noticeId);
  dismissToast(toastId);
}
export function dismissToast(id: number): void {
  write({ toasts: read().toasts.filter((t) => t.id !== id) });
}

// A repeated notice ("Reviews are ready" once per batch) shows once, at its latest arrival, and counts once while
// it is unread.
export function pushUpdate(text: string, gameId?: string, asset?: AssetUpdate): void {
  const { updates, unreadUpdates } = read();
  const matches = (update: Update) =>
    asset
      ? update.asset?.noticeId === asset.noticeId
      : !update.asset && update.gameId === gameId && update.text === text;
  const unreadRepeat = updates.slice(Math.max(0, updates.length - unreadUpdates)).some(matches);
  const nextUnread = unreadRepeat ? unreadUpdates : unreadUpdates + 1;
  write({
    updates: [
      ...updates.filter((update) => !matches(update)),
      { id: nextId++, text, ...(gameId ? { gameId } : {}), ...(asset ? { asset } : {}) },
    ].slice(-Math.max(100, nextUnread)),
    unreadUpdates: nextUnread,
  });
}
export function readUpdates(gameId?: string): void {
  const { updates, unreadUpdates } = read();
  const pending = gameId
    ? []
    : updates.slice(Math.max(0, updates.length - unreadUpdates)).filter((update) => update.asset);
  if (pending.length) {
    const owner = read().updateOwner;
    const epoch = ownerEpoch;
    void Promise.all(
      pending.map((update) =>
        fetch(apiUrl(`/api/v1/notifications/${encodeURIComponent(update.asset!.noticeId)}/read`), {
          method: 'POST',
          credentials: 'include',
          signal: AbortSignal.timeout(10_000),
        })
          .then((response) => response.ok)
          .catch(() => false),
      ),
    ).then((results) => {
      if (read().updateOwner !== owner || ownerEpoch !== epoch) return;
      results.forEach((ok, index) => {
        const update = pending[index];
        if (!ok && update?.asset) pushUpdate(update.text, update.gameId, update.asset);
      });
      if (results.some(Boolean) && typeof window !== 'undefined') window.dispatchEvent(new Event(ASSET_UPDATES_READ));
    });
  }
  if (!gameId) {
    write({ updates: updates.slice(-100), unreadUpdates: 0 });
    return;
  }
  const boundary = Math.max(0, updates.length - unreadUpdates);
  const unread = updates.slice(boundary);
  const remaining = unread.filter((update) => update.gameId !== gameId);
  write({
    updates: [...updates.slice(0, boundary), ...unread.filter((update) => update.gameId === gameId), ...remaining],
    unreadUpdates: remaining.length,
  });
}

export function setUpdateOwner(owner: string | undefined): void {
  if (read().updateOwner !== owner) {
    ownerEpoch++;
    acknowledgedReports.clear();
    write({
      updateOwner: owner,
      updates: [],
      unreadUpdates: 0,
      toasts: read().toasts.filter((toast) => !toast.play && !toast.report),
    });
  }
}

// The creator's updates, and how many are unread; in a game, only the ones about that game.
export function scopedUpdates(
  state: NotifySlice,
  owner: string | undefined,
  gameId?: string,
): { updates: readonly Update[]; unread: number } {
  if (state.updateOwner !== owner) return { updates: [], unread: 0 };
  if (gameId === undefined) return { updates: state.updates, unread: state.unreadUpdates };
  const mine = (update: Update) => update.gameId === gameId;
  return {
    updates: state.updates.filter(mine),
    unread: state.updates.slice(Math.max(0, state.updates.length - state.unreadUpdates)).filter(mine).length,
  };
}
