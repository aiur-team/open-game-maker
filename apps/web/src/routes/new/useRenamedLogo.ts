import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { pushToast } from '../../lib/notify/slice';
import { useKept } from '../../features/scope-chat/wizard-memory';
import { failureLine, logoTurnError, needsFreshSignIn, type LogoBatch } from './logo-response';
import { newDefaultRequest, type ImageChoice, type Request } from './logo-thread';
import { readLogoRequest, sendLogoRequest, type LogoLook, type useNewGameLogo } from './new-game-logo';

/** The one logo asked for after a rename: for which logo and name, and the finished image once the maker chose. */
type Renamed = {
  confirmedKey: string;
  title: string;
  request: Request;
  made?: ImageChoice & { url: string };
  taken?: boolean;
};

const NEW_NAME = 'The game has a new title. Change the lettering to it and keep everything else.';
/** The service answered no, so asking again by itself cannot help. */
const refused = (error: unknown) => error instanceof ApiError && error.status < 500;

/**
 * Talk can agree on another name than the logo says. The logo stays, and one tap makes one more from it with the new
 * name; the maker then takes either (#5212).
 */
export function useRenamedLogo(enabled: boolean, look: LogoLook, logo: ReturnType<typeof useNewGameLogo>) {
  const [kept, setKept] = useKept<Renamed | undefined>('renamedLogo', undefined);
  const renamed = kept?.confirmedKey === logo.confirmedKey ? kept : undefined;
  const requestKey = renamed?.request.requestKey;
  const post = useQuery<LogoBatch>({
    queryKey: ['new-game-logos', 'renamed', requestKey],
    enabled: enabled && renamed !== undefined,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) => sendLogoRequest(renamed!.title, look, renamed!.request, requestSignal)),
  });
  const progress = useQuery<LogoBatch>({
    queryKey: ['new-game-logo-progress', 'renamed', requestKey],
    enabled: enabled && post.data?.status === 'pending',
    retry: false,
    refetchOnWindowFocus: (query) => needsFreshSignIn(query.state.error),
    queryFn: ({ signal }) => withDeadline(signal, (requestSignal) => readLogoRequest(post.data!.id, requestSignal)),
    refetchInterval: ({ state }) =>
      (state.data && state.data.status !== 'pending') || refused(state.error) ? false : 1500,
  });
  const batch = progress.data ?? post.data;
  const option = batch?.status === 'ready' ? batch.options[0] : undefined;
  const made = option && batch ? { requestId: batch.id, index: option.index, url: option.url } : renamed?.made;
  const error = post.error ?? (refused(progress.error) ? progress.error : null);
  const ended = batch?.status === 'failed';
  const failed = !made && (ended || (error !== null && !post.isFetching && !progress.isFetching));
  const { reason } = logoTurnError(error, batch);
  useEffect(() => {
    if (!failed) return;
    pushToast(failureLine(reason, 'logo'));
    // Without an answer the request may still be running, so it stays and the next tap asks for the same one.
    if (ended) setKept(undefined);
  }, [failed, ended, reason, setKept]);

  return {
    /** What the finished card offers beside the old logo; nothing while the name is the logo's own. */
    offer(title: string) {
      const old = logo.selected;
      if (!old?.meta.aiGenerated || title === logo.title) return undefined;
      const mine = renamed !== undefined && renamed.title === title;
      return {
        working: mine && !made && !failed,
        url: mine ? made?.url : undefined,
        taken: mine && made !== undefined && renamed.taken === true,
        make() {
          if (mine) {
            if (failed) void (post.data ? progress : post).refetch();
            return;
          }
          const base = { requestId: old.requestId, index: old.index };
          const request = { ...newDefaultRequest(), messages: [NEW_NAME], base };
          setKept({ confirmedKey: logo.confirmedKey, title, request });
        },
        take: (taken: boolean) => setKept((value) => value && { ...value, made, taken }),
      };
    },
    selection(title: string) {
      if (!renamed?.taken || !renamed.made || renamed.title !== title) return undefined;
      return { requestId: renamed.made.requestId, index: renamed.made.index };
    },
  };
}

export type LogoOffer = NonNullable<ReturnType<ReturnType<typeof useRenamedLogo>['offer']>>;
