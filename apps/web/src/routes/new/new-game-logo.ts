import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { api, ApiError } from '../../lib/api/client';

export type LogoLook = { lookId?: string; vibe?: string };
export type LogoSelection = { requestId: string; index?: number } | LogoLook;

type LogoBatch = {
  id: string;
  status: 'pending' | 'ready' | 'failed';
  options: { index: number; url: string; meta: { aiGenerated: boolean; source: string } }[];
};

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

export function useNewGameLogo(enabled: boolean, suggestion: string, look: LogoLook) {
  const wizard = useId();
  const [titleInput, setTitle] = useState<string>();
  const [request, setRequest] = useState<{ title: string; round: number; lookKey: string }>();
  const [pick, setPick] = useState<{ requestId: string; index: number; options: LogoBatch['options'] }>();
  const [confirmed, setConfirmed] = useState<{ title: string; lookKey: string; selection: LogoSelection }>();
  const title = titleInput ?? suggestion;
  const cleanTitle = title.trim();
  const lookKey = JSON.stringify([look.lookId, look.vibe]);
  const requestedTitle = request?.title === cleanTitle ? cleanTitle : suggestion;
  const refreshRequest = request?.title === requestedTitle && request.lookKey === lookKey ? request : undefined;
  const matchesTitle = cleanTitle === requestedTitle;
  const initial = useQuery({
    queryKey: ['new-game-logos', wizard, requestedTitle, look, refreshRequest?.round],
    enabled: enabled && matchesTitle,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      api<LogoBatch>('/new-game/logos', {
        method: 'POST',
        json: { title: requestedTitle, ...look, ...(refreshRequest ? { refresh: true } : {}) },
        signal,
      }),
  });
  const requestId = initial.data?.id;
  const progress = useQuery({
    queryKey: ['new-game-logo-progress', wizard, requestId],
    enabled: enabled && matchesTitle && Boolean(requestId) && initial.data?.status === 'pending',
    queryFn: ({ signal }) => api<LogoBatch>(`/new-game/logos/${encodeURIComponent(requestId!)}`, { signal }),
    refetchInterval: (query) =>
      query.state.data?.status === 'pending' && !needsFreshSignIn(query.state.error) ? 1500 : false,
    refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
    initialData: initial.data,
  });
  const batch = progress.data ?? initial.data;
  const activePick = pick?.requestId === requestId ? pick : undefined;
  // The generated batch may arrive after someone chose a wordmark. Keep the exact artwork they picked on screen.
  const options = matchesTitle ? (activePick?.options ?? batch?.options ?? []) : [];
  const selected = activePick ? options.find(({ index }) => index === activePick.index) : options[0];
  const busy = matchesTitle && !options.length && (initial.isPending || batch?.status === 'pending');
  const signInRequired = matchesTitle && (needsFreshSignIn(initial.error) || needsFreshSignIn(progress.error));
  let status: string | undefined;
  if (busy) status = 'Generating logo options…';
  if (matchesTitle && !options.length && (initial.isError || progress.isError || batch?.status === 'failed')) {
    status = 'Logo options are unavailable.';
  }
  if (!matchesTitle && cleanTitle) status = 'Generate logo options for this title.';

  return {
    title,
    setTitle,
    options,
    selected,
    status,
    signInRequired,
    busy,
    refreshDisabled: !cleanTitle || (matchesTitle && initial.isFetching),
    refresh: () => {
      setPick(undefined);
      setRequest((current) => ({ title: cleanTitle, round: (current?.round ?? 0) + 1, lookKey }));
    },
    select: (index: number) => {
      if (requestId) setPick({ requestId, index, options });
    },
    confirmed: confirmed && {
      title: confirmed.title,
      selection: confirmed.lookKey === lookKey ? confirmed.selection : look,
    },
    confirm: (index?: number) => {
      const approvedTitle = cleanTitle || suggestion;
      if (matchesTitle && requestId && index !== undefined) setPick({ requestId, index, options });
      setConfirmed({
        title: approvedTitle,
        lookKey,
        // Skip can reach Talk before a preview request has returned. Game creation can generate the default directly.
        selection:
          approvedTitle === requestedTitle && requestId
            ? { requestId, ...(index === undefined ? {} : { index }) }
            : look,
      });
    },
  };
}
