import { useCallback, useEffect, useRef, useState } from 'react';

import { GlassButton } from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import { awakeInterval } from '../../lib/awake';
import type { PublishedCapability, PublishedRelease } from '../../features/editor/api';
import { getOptionalPublished } from '../../features/editor/api';

export type PublishedApi = (gameId: string, etag?: string) => Promise<PublishedCapability>;

export function UpdateIndicator({
  api = getOptionalPublished,
  currentBuildId,
  gameId,
  initialResult,
  onError,
  onPublishedRelease,
  onUpdate,
}: {
  api?: PublishedApi;
  currentBuildId: string;
  gameId: string;
  initialResult?: PublishedCapability;
  onError?(error: unknown): void;
  onPublishedRelease?(release: PublishedRelease | undefined): void;
  /** Left out in a room: it keeps its own build until it ends (#4206), so the page offers no update there (#4303). */
  onUpdate?(): void;
}) {
  const etagRef = useRef<string | undefined>(undefined);
  const baselineBuildRef = useRef<string | undefined>(undefined);
  const initializedRef = useRef(false);
  const [updateBuildId, setUpdateBuildId] = useState<string | undefined>(undefined);
  const initialRef = useRef(initialResult);
  const startedRef = useRef(false);
  const apply = useCallback(
    (result: PublishedCapability) => {
      if (!result.available) {
        initializedRef.current = false;
        baselineBuildRef.current = undefined;
        setUpdateBuildId(undefined);
        onPublishedRelease?.(undefined);
        return;
      }
      if (result.etag !== undefined) etagRef.current = result.etag;
      if (result.modified) {
        const { buildId } = result.value;
        if (initializedRef.current && baselineBuildRef.current !== buildId) {
          setUpdateBuildId(buildId);
        }
        baselineBuildRef.current = buildId;
        initializedRef.current = true;
        onPublishedRelease?.(result.value);
      }
    },
    [onPublishedRelease],
  );
  const poll = useCallback(async () => {
    apply(await api(gameId, etagRef.current));
  }, [api, gameId, apply]);

  useEffect(() => {
    const run = () =>
      void poll().catch((error: unknown) => {
        // The sign-in ended: the game says that itself, and asks for a new one.
        if (!(error instanceof ApiError && error.status === 401)) onError?.(error);
      });
    if (!startedRef.current) {
      startedRef.current = true;
      if (initialRef.current) apply(initialRef.current);
      else run();
    }
    const stop = awakeInterval(run, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [onError, poll, apply]);

  return onUpdate && updateBuildId !== undefined && updateBuildId !== currentBuildId ? (
    <GlassButton tone="go" className="update-indicator" onClick={onUpdate}>
      Update available
    </GlassButton>
  ) : null;
}
