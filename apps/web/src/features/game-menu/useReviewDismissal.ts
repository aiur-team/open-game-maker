import { useRef, useState } from 'react';
import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
type Toast = {
  keys: string[];
  title: string;
  image?: string;
  clip: boolean;
  path: string;
  gameId: string;
  remaining: number;
};

async function refresh(gameId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['game-commands', gameId] }),
    queryClient.invalidateQueries({ queryKey: ['creator-commands'] }),
    queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  ]);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['game-review-rounds', gameId] }),
    queryClient.invalidateQueries({ queryKey: ['game-previews', gameId] }),
  ]);
}

export function useReviewDismissal(onExpire?: () => void) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [toast, setToast] = useState<Toast>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'dismiss' | 'undo' | undefined>();
  const timer = useRef<number | undefined>(undefined);
  const restore = (keys: string[]) =>
    setHidden((current) => {
      const next = new Set(current);
      for (const key of keys) next.delete(key);
      return next;
    });
  const dismissInbox = (
    key: string,
    title: string,
    path: string,
    undoBase: string,
    gameId: string,
    query = '',
    version?: number,
    snapshot?: string,
  ) => {
    const keys = [key];
    setError(undefined);
    setPending(true);
    setHidden((current) => new Set([...current, ...keys]));
    void api<{ id: string; remainingMs: number }>(path, {
      method: 'POST',
      reauthenticate: true,
      ...(version !== undefined ? { json: { version } } : snapshot !== undefined ? { json: { snapshot } } : {}),
    }).then(
      ({ id, remainingMs }) => {
        setPending(false);
        void refresh(gameId);
        if (remainingMs > 0) {
          setToast({
            keys,
            title,
            clip: false,
            path: `${undoBase}/${encodeURIComponent(id)}${query}`,
            gameId,
            remaining: remainingMs,
          });
          timer.current = window.setTimeout(() => {
            onExpire?.();
            setToast(undefined);
            void refresh(gameId);
          }, remainingMs);
        } else void refresh(gameId);
      },
      () => {
        setPending(false);
        restore(keys);
        setError('dismiss');
      },
    );
  };
  const dismiss = (key: string, title: string, image: string | undefined, review: WorkerReview) => {
    const keys = [key];
    if (review.kind !== 'standalone-preview') {
      keys.push(`${review.gameId}:round:${review.round.id}`, `${review.gameId}:preview:${review.round.id}`);
      const buildId = review.kind === 'preview' ? review.preview.buildId : review.round.buildId;
      if (buildId) keys.push(`${review.gameId}:standalone-preview:${buildId}`);
    }
    setError(undefined);
    setPending(true);
    setHidden((current) => new Set([...current, ...keys]));
    const path =
      review.kind === 'standalone-preview'
        ? `/games/${encodeURIComponent(review.gameId)}/previews/${encodeURIComponent(review.preview.ticket)}/${encodeURIComponent(review.preview.buildId)}/dismiss`
        : `/games/${encodeURIComponent(review.gameId)}/review-rounds/${encodeURIComponent(review.round.id)}/dismiss`;
    const clip =
      review.kind !== 'standalone-preview' &&
      review.round.media.find((item) => item.role !== 'target' && (item.kind === 'still' || item.kind === 'clip'))
        ?.kind === 'clip';
    void api<{ remainingMs: number }>(path, { method: 'POST', reauthenticate: true }).then(
      ({ remainingMs }) => {
        setPending(false);
        const remaining = Math.max(0, remainingMs);
        if (remaining > 0) {
          setToast({ keys, title, image, clip, path, gameId: review.gameId, remaining });
          timer.current = window.setTimeout(() => {
            onExpire?.();
            setToast(undefined);
            void refresh(review.gameId);
          }, remaining);
        } else void refresh(review.gameId);
      },
      () => {
        setPending(false);
        restore(keys);
        setError('dismiss');
      },
    );
  };
  const undo = () => {
    if (!toast) return;
    const current = toast;
    setPending(true);
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    setToast(undefined);
    void api(current.path, { method: 'DELETE', reauthenticate: true }).then(
      async () => {
        restore(current.keys);
        setPending(false);
        await refresh(current.gameId);
      },
      async () => {
        setPending(false);
        setError('undo');
        await refresh(current.gameId);
      },
    );
  };
  return { hidden, toast, pending, error, dismiss, dismissInbox, undo };
}
