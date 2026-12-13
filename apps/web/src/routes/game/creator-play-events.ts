import { useEffect, useRef } from 'react';
import { StableIdSchema } from '@ogm/contracts/browser';

import { postPlayEvents, type PlayEvent } from '../../features/creator-analytics/api';
import type { GameFrameController } from '../../features/editor/frame';

type FrameEvent = Pick<PlayEvent, 'name' | 'scope' | 'marker' | 'outcome'>;
const FLUSH_INTERVAL_MS = 15_000;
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
  frame?: Pick<GameFrameController, 'onEvent'>;
  gameId: string;
  branchId?: string;
  releaseId?: string;
  build: PlayEvent['env'];
  principalScope?: string;
};

export function useCreatorPlayEvents({
  frame,
  gameId,
  branchId,
  releaseId,
  build,
  principalScope,
}: CreatorPlayEventsInput) {
  const currentPrincipal = useRef(principalScope);
  currentPrincipal.current = principalScope;

  useEffect(() => {
    if (!frame || !gameId || !branchId || !principalScope || !StableIdSchema.safeParse(branchId).success) return;
    const sessionId = crypto.randomUUID();
    const identity = { branchId, releaseId: StableIdSchema.safeParse(releaseId).data, env: build, sessionId };
    let queued: PlayEvent[] = [];
    let ended = false;
    const enqueue = (event: FrameEvent) => queued.push({ ...event, ...identity, ts: new Date().toISOString() });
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
      enqueue({ name: 'session_end' });
    };

    enqueue({ name: 'session_start' });
    const unsubscribe = frame.onEvent((kind, payload) => {
      if (ended || queued.length >= MAX_PENDING_EVENTS) return;
      const event = frameEvent(kind, payload);
      if (event) enqueue(event);
    });
    const interval = window.setInterval(() => flush(false), FLUSH_INTERVAL_MS);
    const pagehide = (event: PageTransitionEvent) => {
      if (!event.persisted) end();
      flush(true);
    };
    window.addEventListener('pagehide', pagehide);
    return () => {
      unsubscribe();
      window.clearInterval(interval);
      window.removeEventListener('pagehide', pagehide);
      end();
      flush(true);
    };
  }, [frame, gameId, branchId, releaseId, build, principalScope]);
}
