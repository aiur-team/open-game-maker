import { useId, useRef } from 'react';
import { useQueries, type UseQueryOptions } from '@tanstack/react-query';

import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import {
  inFlight,
  logoBatch,
  logoTurnError,
  needsFreshSignIn,
  PhotoLost,
  type LogoBatch,
  type LogoImage,
} from './logo-response';
import { newDefaultRequest, useLogoThread, type ImageChoice, type Request } from './logo-thread';

export { logoImage, type LogoImage } from './logo-response';

/** Everything chosen so far goes with each request (Kevin, 2026-12-20); `kind` names the tab's conversation. */
export type LogoLook = { lookId?: string; vibe?: string; kind?: 'logo' | 'background'; context?: LogoContext };
export type LogoContext = Partial<Record<'genre' | 'world' | 'players' | 'sound', string>> & {
  assets?: { id: string; name: string }[];
};
type LogoFallback = {
  fallbackRequestId?: string;
  fallbackRequestIds?: string[];
  background?: string;
};
export type LogoSelection = ({ requestId: string; index?: number } | { requestKey: string }) & LogoFallback;

export const LOGO_MESSAGE_LIMIT = 500;
const LOGO_FALLBACK_LIMIT = 6;

function logoFallback(requestIds: string[]): LogoFallback {
  if (requestIds.length > 1) return { fallbackRequestIds: requestIds };
  const [requestId] = requestIds;
  return requestId === undefined ? {} : { fallbackRequestId: requestId };
}

function postLogoRequest(title: string, look: LogoLook, request: Request, signal: AbortSignal) {
  return logoBatch('/new-game/logos', {
    method: 'POST',
    json: {
      title,
      ...look,
      requestKey: request.requestKey,
      ...(request.messages.length ? { messages: request.messages } : {}),
      ...(request.image ? { image: request.image } : {}),
      ...(request.base ? { base: request.base } : {}),
      ...(request.logo ? { logo: request.logo } : {}),
      ...(request.refresh ? { refresh: true } : {}),
    },
    signal,
  });
}

export const readLogoRequest = (id: string, signal: AbortSignal) =>
  logoBatch(`/new-game/logos/${encodeURIComponent(id)}`, { signal });

/** Sent again without its photo, a message would make another image, so only what the service already has counts. */
export async function sendLogoRequest(title: string, look: LogoLook, request: Request, signal: AbortSignal) {
  if (!request.photoDropped) return postLogoRequest(title, look, request, signal);
  try {
    return await readLogoRequest(request.requestKey, signal);
  } catch (error) {
    throw error instanceof ApiError && error.status === 404 ? new PhotoLost() : error;
  }
}

async function queueLogoForFinish(
  title: string,
  look: LogoLook,
  request: Request,
  fallback: LogoFallback = {},
  onFailed?: () => void,
): Promise<LogoSelection> {
  try {
    const { id, status } = await withDeadline(AbortSignal.timeout(2500), (signal) =>
      sendLogoRequest(title, look, request, signal),
    );
    if (status === 'failed') onFailed?.();
    return { requestId: id, ...(status === 'ready' ? {} : fallback) };
  } catch (error) {
    // Nothing was made of a message whose photo is gone, so an earlier image stands in, or the caller makes one.
    if (error instanceof PhotoLost && !Object.keys(fallback).length) throw error;
    // Game creation can still link a request the server reserved before the connection was lost.
    return { requestKey: request.requestKey, ...fallback };
  }
}

export function useNewGameLogo(enabled: boolean, title: string, look: LogoLook) {
  const wizard = useId();
  const key = JSON.stringify([title, look.lookId, look.vibe]);
  const finishDefaults = useRef(new Map<string, Request>());
  const [thread, setThread] = useLogoThread(look.kind ?? 'logo', key);
  const post = useQueries<[LogoBatch, Error][]>({
    queries: thread.requests.map((request): UseQueryOptions<LogoBatch> => ({
      queryKey: ['new-game-logos', wizard, key, request.id, request.requestKey],
      // The unsent default (turn 0) is made only if Finish needs it.
      enabled: request.id !== 0,
      staleTime: Infinity,
      retry: false,
      refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
      queryFn: ({ signal }) =>
        withDeadline(signal, (requestSignal) => sendLogoRequest(title, look, request, requestSignal)),
    })),
  });
  const progress = useQueries<[LogoBatch, Error][]>({
    queries: post.map(({ data: batch }, position): UseQueryOptions<LogoBatch> => ({
      queryKey: ['new-game-logo-progress', wizard, key, position, batch?.id],
      enabled: enabled && batch?.status === 'pending',
      queryFn: ({ signal }) => withDeadline(signal, (requestSignal) => readLogoRequest(batch!.id, requestSignal)),
      refetchInterval: (query) =>
        query.state.data?.status === 'pending' && !needsFreshSignIn(query.state.error) ? 1500 : false,
      refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
      initialData: batch,
    })),
  });
  const turns = thread.requests.map(({ id, text, image, requestKey }, position) => {
    const batch = progress.at(position)?.data ?? post.at(position)?.data;
    const error = post.at(position)?.error ?? progress.at(position)?.error;
    const status = error ? 'failed' : (batch?.status ?? (id === 0 ? 'unsent' : 'sending'));
    const fetching = post.at(position)?.isFetching || progress.at(position)?.isFetching;
    return { id, text, image, requestKey, batch, status, fetching, ...logoTurnError(error, batch) } as const;
  });
  const done = turns.filter(({ batch }) => batch?.options.length); // shown on publish, before the receipt
  const ready = done.at(-1);
  const latest = turns.at(-1)!;
  const latestPending = inFlight(latest);
  const byRequest = (requestId: string) => turns.find(({ batch }) => batch?.id === requestId);
  const pick = thread.pick?.ready === undefined || thread.pick.ready === done.length ? thread.pick : undefined;
  const picked = pick && byRequest(pick.requestId)?.batch?.options.find(({ index }) => index === pick.index);
  const first = ready?.batch?.options[0];
  const defaultPick = first && ready?.batch && { ...first, requestId: ready.batch.id };
  const selected = picked && pick ? { ...picked, requestId: pick.requestId } : defaultPick;
  const confirmedPosition = thread.requests.findIndex(({ id }) => id === (thread.confirmed?.turnId ?? 0));
  const confirmedRequest = thread.requests[confirmedPosition];
  const confirmedBatch = turns[confirmedPosition]?.batch;
  const fallbackRequestIds = thread.confirmed?.fallbackRequestIds ?? [];
  const fallback = confirmedBatch?.status === 'ready' ? {} : logoFallback(fallbackRequestIds);
  const confirmed = thread.confirmed &&
    confirmedRequest && {
      title,
      selection: confirmedBatch
        ? {
            requestId: confirmedBatch.id,
            ...(thread.confirmed.index !== undefined ? { index: thread.confirmed.index } : {}),
            ...fallback,
          }
        : { requestKey: confirmedRequest.requestKey, ...fallback },
    };

  return {
    title,
    turns,
    selected,
    confirmed,
    /** Changes when the maker leaves the step with another logo, not when one finishes late. */
    confirmedKey: JSON.stringify([key, thread.confirmed?.turnId, thread.confirmed?.index]),
    send: async (value: string, image?: LogoImage, logo?: ImageChoice) => {
      const text = value.trim();
      if (text.length > LOGO_MESSAGE_LIMIT) throw new RangeError('Keep each logo message to 500 characters.');
      const requestKey = crypto.randomUUID();
      setThread((current) => {
        const previous = current.requests.at(-1)!;
        const messages = text ? [...previous.messages, text].slice(-8) : previous.messages;
        const base = selected && { requestId: selected.requestId, index: selected.index };
        const round = { id: previous.id + 1, requestKey, text, messages, image, base, logo };
        return {
          ...current,
          pick: current.pick?.explicit ? { ...current.pick, ready: current.pick.ready ?? done.length } : undefined,
          requests: [...current.requests, round],
        };
      });
    },
    retry: (id = latest.id) => {
      const position = turns.findIndex((turn) => turn.id === id);
      const turn = turns[position];
      if (turn?.status !== 'failed') return;
      if (turn.batch?.status === 'pending') {
        void progress[position]?.refetch();
      } else if (!turn.batch) {
        void post[position]?.refetch();
      } else {
        const requestKey = crypto.randomUUID();
        setThread((current) => ({
          ...current,
          requests: current.requests.map((request) =>
            request.id === id ? { ...request, requestKey, refresh: true } : request,
          ),
        }));
      }
    },
    select: (requestId: string, index: number) =>
      setThread((current) => ({ ...current, pick: { requestId, index, explicit: true, ready: done.length } })),
    confirm: (action: 'skip' | 'next') => {
      const explicit = action === 'next' && thread.pick?.explicit === true;
      const chosen = action === 'next' ? selected : latestPending ? undefined : defaultPick;
      const turn = chosen ? byRequest(chosen.requestId)! : ([...turns].reverse().find(inFlight) ?? latest);
      const earlier = turns.filter((candidate) => candidate.id < turn.id && inFlight(candidate));
      const fallbackRequestIds = [
        defaultPick?.requestId,
        ...earlier.map(({ batch, requestKey }) => batch?.id ?? requestKey),
      ]
        .filter((requestId) => requestId !== undefined)
        .slice(0, LOGO_FALLBACK_LIMIT);
      setThread((current) => ({
        ...current,
        pick: chosen && { requestId: chosen.requestId, index: chosen.index, explicit }, // pinned for Finish
        confirmed: {
          turnId: turn.id,
          index: chosen?.index,
          fallbackRequestIds: chosen ? [] : fallbackRequestIds,
        },
      }));
    },
    finishSelection: async (agreedTitle: string): Promise<LogoSelection> => {
      // A logo the maker has stays when Talk agrees on another name (#5212). A new one is their own choice.
      if (confirmedBatch && (confirmedBatch.status !== 'failed' || fallbackRequestIds.length > 0)) {
        return {
          requestId: confirmedBatch.id,
          ...(thread.confirmed?.index !== undefined ? { index: thread.confirmed.index } : {}),
          ...fallback,
        };
      }
      if (confirmedRequest && !confirmedBatch && (confirmedRequest.id !== 0 || agreedTitle === title)) {
        // Under another name only what the service already has counts; it is not asked for the old name again.
        const known = agreedTitle === title ? confirmedRequest : { ...confirmedRequest, photoDropped: true };
        try {
          return await queueLogoForFinish(title, look, known, fallback);
        } catch {
          // It was never made: the words make a logo below, under a key of its own.
        }
      }
      // Without a logo yet, the game gets one in the confirmed art direction with the agreed name.
      const finishKey = JSON.stringify([agreedTitle, key, confirmedRequest?.requestKey]);
      const request = finishDefaults.current.get(finishKey) ?? {
        ...newDefaultRequest(),
        messages: confirmedRequest?.messages ?? [],
        image: confirmedRequest?.image,
      };
      finishDefaults.current.set(finishKey, request);
      return queueLogoForFinish(agreedTitle, look, request, undefined, () => {
        if (finishDefaults.current.get(finishKey) === request) finishDefaults.current.delete(finishKey);
      });
    },
  };
}
