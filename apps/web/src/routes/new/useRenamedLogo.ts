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
export type Renamed = {
  /** Names the logo it was made from, so that another one starts over. */
  from: string;
  title: string;
  request: Request;
  made?: ImageChoice & { url: string };
  taken?: boolean;
};
/** The logo there is: the name on it, and the image when it is one the service made. */
type OldLogo = { key: string; title: string; image?: ImageChoice };
type Store = readonly [Renamed | undefined, (next: (value: Renamed | undefined) => Renamed | undefined) => void];

const NEW_NAME = 'The game has a new title. Change the lettering to it and keep everything else.';
/** The service answered no, so asking again by itself cannot help. */
const refused = (error: unknown) => error instanceof ApiError && error.status < 500;

/** Offers one more logo with the game's new name, made from the old one; the maker then takes either (#5212). */
export function useLogoOffer(enabled: boolean, look: LogoLook, old: OldLogo, [kept, setKept]: Store) {
  const renamed = kept?.from === old.key ? kept : undefined;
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
    if (ended) setKept(() => undefined);
  }, [failed, ended, reason, setKept]);

  return {
    /** What the finished card offers beside the old logo; nothing while the name is the logo's own. */
    offer(title: string) {
      const { image } = old;
      if (!image || title === old.title) return undefined;
      const mine = renamed !== undefined && renamed.title === title;
      return {
        working: mine && !made && !failed,
        /** The new one, once it is made. */
        made: mine ? made : undefined,
        taken: mine && made !== undefined && renamed.taken === true,
        make() {
          if (mine) {
            if (failed) void (post.data ? progress : post).refetch();
            return;
          }
          const base = { requestId: image.requestId, index: image.index };
          const request = { ...newDefaultRequest(), messages: [NEW_NAME], base };
          setKept(() => ({ from: old.key, title, request }));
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

/** In New Game, Talk can agree on another name than the logo says. */
export function useRenamedLogo(enabled: boolean, look: LogoLook, logo: ReturnType<typeof useNewGameLogo>) {
  const store = useKept<Renamed | undefined>('renamedLogo', undefined);
  const { selected, title, confirmedKey: key } = logo;
  return useLogoOffer(enabled, look, { key, title, image: selected?.meta.aiGenerated ? selected : undefined }, store);
}

export type LogoOffer = NonNullable<ReturnType<ReturnType<typeof useLogoOffer>['offer']>>;
