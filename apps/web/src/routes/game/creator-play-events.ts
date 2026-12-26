import { useEffect, useRef } from 'react';
import { FrameStatsSchema, StableIdSchema, type FrameStats } from '@ogm/contracts/browser';

import { postPlayEvents, type PlayEvent } from '../../features/creator-analytics/api';
import { NO_BUILD_ID } from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { frameDeviceKind, startFrameTimer } from './frame-timing';
import { leftMatch, reloadedMidMatch, seenInMatch } from './reload-marker';

type FrameEvent = Pick<PlayEvent, 'name' | 'scope' | 'marker' | 'outcome' | 'props'>;
const FLUSH_INTERVAL_MS = 15_000;
/* One frame-timing summary rides in every eighth batch (two minutes) and in the last one. */
const FRAME_STATS_EVERY = 8;
/* Bounds a final keepalive request and leaves room for the session end event. */
const MAX_PENDING_EVENTS = 63;

function label(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 64 && value.trim() !== '' ? value : undefined;
}

function frameEvent(kind: string, payload: unknown): FrameEvent | undefined {
  if (kind !== 'analytics' && kind !== 'checkpoint') return undefined;
  const event =
    payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  const marker = label(event.marker);
  if (kind === 'checkpoint') return { name: 'marker', marker: marker ?? 'checkpoint' };

  const scope = label(event.scope);
  const { name, outcome } = event;
  if (name === 'complete') return { name };
  if (name === 'marker' && marker !== undefined) return { name, marker };
  if (name === 'attempt_start' && scope !== undefined) return { name, scope };
  if (
    name === 'attempt_end' &&
    scope !== undefined &&
    (outcome === 'complete' || outcome === 'fail' || outcome === 'quit')
  ) {
    return { name, scope, outcome, marker };
  }
  return undefined;
}

type CreatorPlayEventsInput = {
  frame?: Pick<GameFrameController, 'onEvent' | 'onPaused'>;
  gameId: string;
  branchId?: string;
  releaseId?: string;
  build: PlayEvent['env'];
  /** The running build; without it no frame timing is sent. */
  buildId?: string;
  principalScope?: string;
};

export function useCreatorPlayEvents({
  frame,
  gameId,
  branchId,
  releaseId,
  build,
  buildId,
  principalScope,
}: CreatorPlayEventsInput) {
  const currentPrincipal = useRef(principalScope);
  currentPrincipal.current = principalScope;
  // A rebuild changes the build mid-session; the session goes on and later summaries name the new build.
  const currentBuild = useRef(buildId);
  currentBuild.current = buildId;

  useEffect(() => {
    if (!frame || !gameId || !branchId || !principalScope || !StableIdSchema.safeParse(branchId).success) return;
    const sessionId = crypto.randomUUID();
    const identity = { branchId, releaseId: StableIdSchema.safeParse(releaseId).data, env: build, sessionId };
    let queued: PlayEvent[] = [];
    let ended = false;
    const enqueue = (event: FrameEvent) => queued.push({ ...event, ...identity, ts: new Date().toISOString() });
    const timer = startFrameTimer();
    const unpause = frame.onPaused?.((paused) => timer.setPaused(paused));
    let flushes = 0;
    // Waits for the session's first summary that is sent.
    let reloads = reloadedMidMatch(() => localStorage, gameId, Date.now()) ? 1 : 0;
    seenInMatch(() => localStorage, gameId, Date.now());
    const frameStats = () => {
      const frames = timer.take();
      const timedBuild = FrameStatsSchema.shape.buildId.safeParse(currentBuild.current).data;
      if (!frames || !timedBuild || timedBuild === NO_BUILD_ID) return;
      const box = document.querySelector('iframe[title="Game"]')?.getBoundingClientRect();
      // Sizes to 10 px: enough to tell screens apart, too coarse to single out a device.
      const props = {
        ...frames,
        width: Math.round((box?.width ?? 0) / 10) * 10,
        height: Math.round((box?.height ?? 0) / 10) * 10,
        dpr: Math.round(window.devicePixelRatio * 10) / 10,
        deviceKind: frameDeviceKind(navigator.userAgent, navigator.maxTouchPoints),
        buildId: timedBuild,
        reloadedMidMatch: reloads,
      } satisfies FrameStats;
      enqueue({ name: 'frame_stats', props });
      reloads = 0;
    };
    const flush = (keepalive: boolean) => {
      const events = queued;
      queued = [];
      if (events.length && currentPrincipal.current === principalScope) {
        void postPlayEvents(gameId, events, keepalive).catch(() => undefined);
      }
    };
    const end = () => {
      if (ended) return;
      ended = true;
      leftMatch(() => localStorage);
      frameStats();
      enqueue({ name: 'session_end' });
    };

    enqueue({ name: 'session_start' });
    const unsubscribe = frame.onEvent((kind, payload) => {
      if (ended || queued.length >= MAX_PENDING_EVENTS) return;
      const event = frameEvent(kind, payload);
      if (event) enqueue(event);
    });
    const interval = window.setInterval(() => {
      flushes += 1;
      seenInMatch(() => localStorage, gameId, Date.now());
      if (flushes % FRAME_STATS_EVERY === 0) frameStats();
      flush(false);
    }, FLUSH_INTERVAL_MS);
    const pagehide = (event: PageTransitionEvent) => {
      if (!event.persisted) end();
      flush(true);
    };
    window.addEventListener('pagehide', pagehide);
    return () => {
      unsubscribe();
      unpause?.();
      timer.stop();
      window.clearInterval(interval);
      window.removeEventListener('pagehide', pagehide);
      end();
      flush(true);
    };
  }, [frame, gameId, branchId, releaseId, build, principalScope]);
}
