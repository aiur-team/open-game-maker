import { useEffect, useEffectEvent, useRef, useState } from 'react';

import type { PublishedCapability, PublishedRelease } from '../../features/editor/api';
import { getRunningReleaseId } from './published-release';

/**
 * Which release the running build is. That answer can come after the game started, and somebody can publish the running
 * build meanwhile. Neither starts the game again (#5067): it goes on as it began, until something else (`run`) does.
 */
export function useRunningRelease(asked: {
  gameId: string;
  buildId: string | undefined;
  run: string;
  /** What the page read before it started the game. */
  launched: { release: PublishedCapability | undefined; live?: PublishedRelease } | undefined;
}) {
  const { gameId, buildId, run, launched } = asked;
  const [polled, setPublishedRelease] = useState<PublishedRelease>();
  const [last, setLast] = useState<PublishedRelease>();
  const publishedRelease = polled ?? launched?.live;
  const runningRelease = publishedRelease?.buildId === buildId ? publishedRelease : undefined;
  useEffect(() => {
    if (runningRelease) setLast(runningRelease);
  }, [runningRelease]);
  const started = useRef<{ run: string; isReleased: boolean }>(undefined);
  const startedReleased = started.current?.run === run ? started.current.isReleased : runningRelease !== undefined;
  const releaseIdNow = getRunningReleaseId(gameId, buildId, launched?.release, publishedRelease);
  const onFrameStart = useEffectEvent(() => {
    started.current = { run, isReleased: startedReleased };
    return releaseIdNow;
  });
  const version = (runningRelease ?? (last?.buildId === buildId ? last : undefined))?.version;
  return { publishedRelease, setPublishedRelease, startedReleased, releaseIdNow, onFrameStart, version };
}
