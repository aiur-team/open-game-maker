import { queryClient } from '../../app/query';
import { api, ApiError } from '../api/client';
import { askToast, dismissToast, notifyState, type OriginalUpdate } from './slice';

type Answer = 'later' | 'integrate';
const pin = /^[a-f0-9]{40}$/u;
/** Answered in this tab; a stream that reconnects may bring the notice again. */
const answered = new Set<string>();
const keyOf = ({ gameId, revision }: OriginalUpdate) => `${gameId}:${revision}`;

function dropNotices(matches: (about: OriginalUpdate) => boolean): void {
  for (const { id, about } of notifyState().toasts) if (about && matches(about)) dismissToast(id);
}

/** Keeps the answer with the account, so the owner is not asked about this revision again. */
export async function answerOriginalUpdate(about: OriginalUpdate, answer: Answer, userId?: string): Promise<void> {
  answered.add(keyOf(about));
  dropNotices((shown) => keyOf(shown) === keyOf(about));
  try {
    await api(`/games/${encodeURIComponent(about.gameId)}/upstream-update/answer`, {
      method: 'POST',
      json: { upstreamRevision: about.revision, answer },
      ...(userId ? { expectedUserId: userId } : {}),
    });
  } catch (error) {
    answered.delete(keyOf(about));
    throw error;
  }
}

function ask(text: string, about: OriginalUpdate, noticeId: unknown): void {
  const later = () =>
    void answerOriginalUpdate(about, 'later').then(
      () => queryClient.invalidateQueries({ queryKey: ['external-update'] }),
      (error: unknown) => {
        if (!(error instanceof ApiError && (error.status === 403 || error.status === 404)))
          return ask(text, about, noticeId);
        /* The game is no longer theirs to answer for. */
        answered.add(keyOf(about));
        return api(`/notifications/${encodeURIComponent(String(noticeId))}/read`, { method: 'POST' }).catch(() => {});
      },
    );
  askToast(
    text,
    [
      { label: 'Later', choose: later },
      {
        label: 'Integrate with an agent',
        choose: () => {},
        open: { to: `/all/game/${encodeURIComponent(about.gameId)}/source`, state: { integrate: about.revision } },
      },
    ],
    about,
  );
}

/** A new revision of an imported game's original, with its two choices. A newer one takes the place of the last. */
export function showOriginalUpdate(text: string, message: MessageEvent<string>): void {
  let item: { id?: unknown; readAt?: unknown; data?: { gameId?: unknown; revision?: unknown } };
  try {
    item = JSON.parse(message.data) as typeof item;
  } catch {
    return;
  }
  const { gameId, revision } = item.data ?? {};
  if (item.readAt || typeof gameId !== 'string' || typeof revision !== 'string' || !pin.test(revision)) return;
  const about = { gameId, revision };
  if (answered.has(keyOf(about))) return;
  dropNotices((shown) => shown.gameId === gameId);
  /* An open or remembered screen may still say that the game is up to date. */
  void queryClient.invalidateQueries({ queryKey: ['external-update'] });
  ask(text, about, item.id);
}
