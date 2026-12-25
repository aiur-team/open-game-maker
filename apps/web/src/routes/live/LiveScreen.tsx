import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesignDoc } from '@ogm/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { mountGameFrame, type GameFrameController, type GameFrameState } from '../../features/editor/frame';
import { BUG_STILLS } from '../../features/game-menu/bug-capture';
import { FrameCover } from '../../features/live-preview/FrameCover';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { PlatformHud } from '../game/PlatformHud';
import { DeadEnd } from '../play/DeadEnd';
import { StudioBackdrop } from '../../app/StudioChrome';
import { GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { MenuRing } from '../../components/MenuCircle';
import { bugContext, sendReport, setBugContext } from '../../features/bug-report';
import { boundedReportText, fileBug } from '../../features/game-menu/file-bug';
import { admitJob } from '../../features/scope-chat/admit';
import { JobConversationModal } from '../../features/build-chat/JobConversationModal';
import { gameJobsQueryKey, myJobsQueryKey } from '../../features/build-chat/jobs';
import { FreshSignIn, needsFreshSignIn } from '../admin/AdminError';
import { useEarlyAwayHold } from '../game/away-pause';
import { usePlayKeyboard } from '../game/use-play-keyboard';
import { playLinkDenial } from '../play/api';
import '../../features/commands-inbox/review-deck.css';
import '../games/games.css';
import '../slice/slice.css';

type LiveAccess = { gameId: string; version: string; design: { rev: number; doc: DesignDoc } };

function liveAwayKey(slug: string, ticket: string): string {
  return `ogm.live.away.${encodeURIComponent(slug)}.${encodeURIComponent(ticket)}`;
}

function liveAwayStored(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function storeLiveAway(key: string, away: boolean): void {
  try {
    if (away) sessionStorage.setItem(key, '1');
    else sessionStorage.removeItem(key);
  } catch {
    // The in-memory hold still pauses when storage is unavailable.
  }
}

export function LiveScreen() {
  const { slug = '', ticket = '' } = useParams();
  return <LiveGame key={`${slug}\n${ticket}`} slug={slug} ticket={ticket} />;
}

function LiveGame({ slug, ticket }: { slug: string; ticket: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = useSession();
  const principal = sessionPending ? undefined : session?.user.id;
  const sessionId = sessionPending ? undefined : session?.session?.id;
  const [search] = useSearchParams();
  const scenario = search.get('scenario')?.trim();
  const generation = search.get('generation');
  const game = useQuery({
    queryKey: ['live-resolve', slug, ticket, principal, sessionId],
    queryFn: async () =>
      (
        await api<{ game: { id: string; owner: boolean } }>(
          `/games/live-resolve/${encodeURIComponent(slug)}/${encodeURIComponent(ticket)}`,
        )
      ).game,
    enabled: Boolean(slug && ticket && principal),
    retry: false,
  });
  const access = useQuery({
    queryKey: ['live-access', game.data?.id, ticket, principal, sessionId, generation],
    queryFn: () =>
      api<LiveAccess>(
        `/games/${encodeURIComponent(game.data!.id)}/live/${encodeURIComponent(ticket)}${generation === null ? '' : `?generation=${encodeURIComponent(generation)}`}`,
        { headers: { 'x-ogm-live-transport': '1' } },
      ),
    enabled: !!game.data?.id && !!ticket && !!principal,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<GameFrameState['bridgeState']>('connecting');
  const [frame, setFrame] = useState<GameFrameController>();
  const awayKey = liveAwayKey(slug, ticket);
  const [paused, setPaused] = useState(() => liveAwayStored(awayKey));
  const awayHold = useRef(paused);
  const menuResumePending = useRef(false);
  // A cached capability points at an earlier generation. Wait for the fresh lookup on each visit.
  const live = !principal || access.isFetching || access.isError ? undefined : access.data;
  const comingSoon = [game.error, access.error].some((error) => playLinkDenial(error) === 'coming_soon');
  const signInAgain = needsFreshSignIn(game.error) || needsFreshSignIn(access.error);
  const failed = game.isError || access.isError || state === 'error';
  const captureBugStills = useCallback(async () => {
    if (!frame) return [];
    const images = await Promise.all(BUG_STILLS.map(([offset]) => frame.captureStill(offset)));
    return BUG_STILLS.flatMap(([, label], index) => (images[index] ? [{ label, ...images[index]! }] : []));
  }, [frame]);
  useEffect(() => {
    const gameId = live?.gameId;
    return () => {
      if (gameId && bugContext().gameId === gameId) setBugContext({});
    };
  }, [live?.gameId]);
  useEarlyAwayHold(Boolean(slug && ticket), '', awayHold, () => {
    storeLiveAway(awayKey, true);
    frame?.pause();
    setPaused(true);
  });
  useEffect(() => {
    if (!container.current || !live) return;
    const frame = mountGameFrame({
      container: container.current,
      gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
      gameId: live.gameId,
      buildId: live.version,
      authenticatedAssets: true,
      live: true,
      liveVersion: live.version,
      liveTicket: ticket,
      mode: 'play',
      design: live.design,
      params: scenario ? { scenario } : {},
      startupRestore: async () => undefined,
      resumeAfterStartup: () => !awayHold.current,
      onState: (next) => setState(next.bridgeState),
      onPauseRequest: () => {
        menuResumePending.current = true;
        awayHold.current = true;
        frame.pause();
        setPaused(true);
      },
    });
    if (awayHold.current) frame.pause();
    setFrame(frame);
    return () => {
      menuResumePending.current = false;
      frame.dispose();
      setFrame(undefined);
      setPaused(awayHold.current);
    };
  }, [live, scenario, ticket]);
  useEffect(() => {
    if (state === 'ready' && awayHold.current) frame?.pause();
  }, [frame, state]);
  usePlayKeyboard(frame, state === 'ready' && !paused);
  /* A refused or failed lookup leaves no game and no menu, so it needs its own way back (#3968). */
  if (((game.isError && !game.data) || access.isError) && !signInAgain && !comingSoon) {
    return (
      <div className="app-chrome">
        <StudioBackdrop />
        <main>
          <DeadEnd>The game did not load.</DeadEnd>
        </main>
      </div>
    );
  }
  return (
    <main className="slice-screen review-deck-playable is-game-playing">
      <div className="review-deck-playable-frame" ref={container} />
      {(live || failed) && !signInAgain && !comingSoon ? (
        <FrameCover gameId={live?.gameId ?? ''} state={failed ? 'error' : state} />
      ) : null}
      {frame && live && !paused ? (
        <div className="studio-menu-control">
          <GlassOrb
            className="studio-menu-button"
            data-game-play="true"
            aria-label="Menu"
            onClick={() => {
              menuResumePending.current = true;
              awayHold.current = true;
              frame.pause();
              setPaused(true);
            }}
          >
            <MenuRing />
            <Icon name="menu" />
          </GlassOrb>
        </div>
      ) : null}
      {frame && live ? (
        <PlatformHud
          build="draft"
          frame={frame}
          gameId={live.gameId}
          saveContext={{ branch: 'main', buildId: live.version }}
          saves={false}
          onLeave={() => void navigate('/all')}
          bug={{
            readLog: () => `game ${live.gameId}\nbuild live-${ticket}\nmode play\nbridge ${frame.state().bridgeState}`,
            captureStills: game.data?.owner ? captureBugStills : undefined,
            file: async (text, log, attempt, captures, _replay, play) => {
              setBugContext({ gameId: live.gameId, buildHash: `live-${ticket}` });
              if (game.data?.owner) {
                const result = await fileBug(
                  {
                    admit: admitJob,
                    report: (input) => sendReport({ ...input, omitError: true, requireDelivery: true }),
                  },
                  { gameId: live.gameId, branchId: 'main', owner: true },
                  { text, log, attempt, captures, signal: play?.signal },
                );
                if (result.jobId) {
                  void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(live.gameId) });
                  void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
                }
                return result;
              }
              await sendReport({
                text: boundedReportText(text, log),
                requestKey: `bug-${attempt}`,
                skipRepair: true,
                liveTicket: ticket,
                omitError: true,
              });
              return {};
            },
          }}
          open={paused}
          paused={paused}
          onResume={() => {
            if (menuResumePending.current) frame.menuResume?.();
            menuResumePending.current = false;
            awayHold.current = false;
            storeLiveAway(awayKey, false);
            setPaused(false);
          }}
        />
      ) : null}
      {game.data?.owner ? <JobConversationModal /> : null}
      {signInAgain || comingSoon ? (
        <div className="review-deck-playable-state slice-screen-state" role="status">
          {signInAgain ? <FreshSignIn /> : <span className="game-new-badge live-coming-soon">Coming soon</span>}
        </div>
      ) : null}
    </main>
  );
}
