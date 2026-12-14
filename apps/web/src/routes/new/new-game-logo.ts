import { useId, useRef, useState } from 'react';
import { useQueries, type UseQueryOptions } from '@tanstack/react-query';

import { api, ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';

export type LogoLook = { lookId?: string; vibe?: string };
type LogoFallback = {
  fallbackRequestId?: string;
  fallbackRequestIds?: string[];
};
export type LogoSelection = ({ requestId: string; index?: number } | { requestKey: string }) & LogoFallback;
export type LogoFontFeedback = { like?: { id: string; label: string }; dislike?: { id: string; label: string } };
type LogoOption = { index: number; url: string; meta: { aiGenerated: boolean; source: string } };
type LogoBatch = { id: string; status: 'pending' | 'ready' | 'failed'; options: LogoOption[] };
type Request = {
  id: number;
  requestKey: string;
  messages: string[];
  text?: string;
  fonts?: LogoFontFeedback;
  refresh?: boolean;
};
type Pick = { requestId: string; index: number; explicit: boolean };
type Thread = {
  key: string;
  requests: Request[];
  fonts: LogoFontFeedback;
  pick?: Pick;
  confirmed?: { turnId: number; index?: number; fallbackRequestIds: string[] };
};

export const LOGO_MESSAGE_LIMIT = 500;
const LOGO_FALLBACK_LIMIT = 6;

function logoFallback(requestIds: string[]): LogoFallback {
  if (requestIds.length > 1) return { fallbackRequestIds: requestIds };
  const [requestId] = requestIds;
  return requestId === undefined ? {} : { fallbackRequestId: requestId };
}

function postLogoRequest(title: string, look: LogoLook, request: Request, signal: AbortSignal) {
  const fonts = request.fonts && { like: request.fonts.like?.id, dislike: request.fonts.dislike?.id };
  return api<LogoBatch>('/new-game/logos', {
    method: 'POST',
    json: {
      title,
      ...look,
      requestKey: request.requestKey,
      ...(request.messages.length ? { messages: request.messages } : {}),
      ...(fonts?.like || fonts?.dislike ? { fonts } : {}),
      ...(request.refresh ? { refresh: true } : {}),
    },
    signal,
  });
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
      postLogoRequest(title, look, request, signal),
    );
    if (status === 'failed') onFailed?.();
    return { requestId: id, ...(status === 'ready' ? {} : fallback) };
  } catch {
    // Game creation can still link a request the server reserved before the connection was lost.
    return { requestKey: request.requestKey, ...fallback };
  }
}

function needsFreshSignIn(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    typeof error.body === 'object' &&
    error.body !== null &&
    'error' in error.body &&
    error.body.error === 'fresh_sign_in_required'
  );
}

function newThread(key: string): Thread {
  return { key, requests: [newDefaultRequest()], fonts: {} };
}

function newDefaultRequest(): Request {
  return { id: 0, requestKey: crypto.randomUUID(), messages: [] };
}

export function useNewGameLogo(enabled: boolean, title: string, look: LogoLook) {
  const wizard = useId();
  const key = JSON.stringify([title, look.lookId, look.vibe]);
  const finishDefaults = useRef(new Map<string, Request>());
  const [saved, setThread] = useState(() => newThread(key));
  const thread = saved.key === key ? saved : newThread(key);
  if (saved !== thread) setThread(thread);
  const post = useQueries<[LogoBatch, Error][]>({
    queries: thread.requests.map((request): UseQueryOptions<LogoBatch> => ({
      queryKey: ['new-game-logos', wizard, key, request.id, request.requestKey],
      enabled: enabled || request.id !== 0,
      staleTime: Infinity,
      retry: false,
      refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
      queryFn: ({ signal }) =>
        withDeadline(signal, (requestSignal) => postLogoRequest(title, look, request, requestSignal)),
    })),
  });
  const progress = useQueries<[LogoBatch, Error][]>({
    queries: post.map(({ data: batch }, position): UseQueryOptions<LogoBatch> => ({
      queryKey: ['new-game-logo-progress', wizard, key, position, batch?.id],
      enabled: enabled && batch?.status === 'pending',
      queryFn: ({ signal }) =>
        withDeadline(signal, (requestSignal) =>
          api<LogoBatch>(`/new-game/logos/${encodeURIComponent(batch!.id)}`, { signal: requestSignal }),
        ),
      refetchInterval: (query) =>
        query.state.data?.status === 'pending' && !needsFreshSignIn(query.state.error) ? 1500 : false,
      refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
      initialData: batch,
    })),
  });
  const turns = thread.requests.map(({ id, text, fonts, requestKey }, position) => {
    const batch = progress.at(position)?.data ?? post.at(position)?.data;
    const error = post.at(position)?.error ?? progress.at(position)?.error;
    const status = error ? 'failed' : (batch?.status ?? 'sending');
    const fetching = post.at(position)?.isFetching || progress.at(position)?.isFetching;
    return { id, text, fonts, requestKey, batch, status, fetching, signInRequired: needsFreshSignIn(error) } as const;
  });
  const ready = [...turns].reverse().find(({ batch }) => batch?.status === 'ready');
  const latest = turns.at(-1)!;
  const latestPending = latest.status === 'sending' || latest.batch?.status === 'pending';
  const byRequest = (requestId: string) => turns.find(({ batch }) => batch?.id === requestId);
  const picked =
    thread.pick && byRequest(thread.pick.requestId)?.batch?.options.find(({ index }) => index === thread.pick?.index);
  const first = ready?.batch?.options[0];
  const defaultPick = first && ready?.batch && { ...first, requestId: ready.batch.id };
  const selected = picked && thread.pick ? { ...picked, requestId: thread.pick.requestId } : defaultPick;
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
    fonts: thread.fonts,
    selected,
    confirmed,
    setFonts: (fonts: LogoFontFeedback) => setThread((current) => ({ ...current, fonts })),
    send: async (value: string) => {
      const text = value.trim();
      if (text.length > LOGO_MESSAGE_LIMIT) throw new RangeError('Keep each logo message to 500 characters.');
      if (!text && !thread.fonts.like && !thread.fonts.dislike) return;
      const requestKey = crypto.randomUUID();
      setThread((current) => {
        const previous = current.requests.at(-1)!;
        const messages = text ? [...previous.messages, text].slice(-8) : previous.messages;
        const round = { id: previous.id + 1, requestKey, text, messages, fonts: current.fonts };
        return {
          ...current,
          pick: current.pick?.explicit ? current.pick : undefined,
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
      setThread((current) => ({ ...current, pick: { requestId, index, explicit: true } })),
    confirm: (action: 'skip' | 'next') => {
      const explicit = action === 'next' && thread.pick?.explicit === true;
      const chosen = action === 'next' ? selected : latestPending ? undefined : defaultPick;
      const pending = [...turns]
        .reverse()
        .find((turn) => turn.batch?.status === 'pending' || turn.status === 'sending');
      const turn = chosen ? byRequest(chosen.requestId)! : (pending ?? latest);
      const earlier = turns.filter(
        (candidate) =>
          candidate.id < turn.id && (candidate.batch?.status === 'pending' || candidate.status === 'sending'),
      );
      const fallbackRequestIds = [
        defaultPick?.requestId,
        ...earlier.map(({ batch, requestKey }) => batch?.id ?? requestKey),
      ]
        .filter((requestId) => requestId !== undefined)
        .slice(0, LOGO_FALLBACK_LIMIT);
      setThread((current) => ({
        ...current,
        pick: chosen && { requestId: chosen.requestId, index: chosen.index, explicit },
        confirmed: {
          turnId: turn.id,
          index: chosen?.index,
          fallbackRequestIds: chosen ? [] : fallbackRequestIds,
        },
      }));
    },
    finishSelection: (agreedTitle: string): Promise<LogoSelection> => {
      if (agreedTitle === title) {
        if (confirmedBatch && (confirmedBatch.status !== 'failed' || fallbackRequestIds.length > 0)) {
          return Promise.resolve({
            requestId: confirmedBatch.id,
            ...(thread.confirmed?.index !== undefined ? { index: thread.confirmed.index } : {}),
            ...fallback,
          });
        }
        if (confirmedRequest && !confirmedBatch) {
          return queueLogoForFinish(title, look, confirmedRequest, fallback);
        }
      }
      // Regenerate the lettering for a title agreed in Talk, keeping the confirmed art direction.
      const finishKey = JSON.stringify([agreedTitle, key, confirmedRequest?.requestKey]);
      const request = finishDefaults.current.get(finishKey) ?? {
        ...newDefaultRequest(),
        messages: confirmedRequest?.messages ?? [],
        fonts: confirmedRequest?.fonts,
      };
      finishDefaults.current.set(finishKey, request);
      return queueLogoForFinish(agreedTitle, look, request, undefined, () => {
        if (finishDefaults.current.get(finishKey) === request) finishDefaults.current.delete(finishKey);
      });
    },
  };
}
