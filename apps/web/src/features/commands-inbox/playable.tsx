import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { GameCommand } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassOrb, GlassPlayButton } from '../../components/glass';
import { getDesignSnapshot } from '../editor/api';
import { mountGameFrame, type GameFrameState } from '../editor/frame';
import { FrameCover } from '../live-preview/FrameCover';
import { mediaKindOf, nextCompare, playableParams, withoutLinks } from './review';
import { useReviewPlayGate } from './review-play-gate';

type Option = GameCommand['options'][number];

// A playable card (#608): a gameplay-feel question is judged by playing it, so the card runs a short slice of the game
// itself. The game's build plays in the card's own sandboxed frame from the games host (its CSP and frame-ancestors
// still apply) with the option's scenario, and the host's touch buttons, keys and gamepad drive it. After the option's
// seconds the game pauses so the creator can judge the option. The viewer has explicit Previous, Next and Play
// controls. Once paused, the card offers the slice again and, when more than one option is playable, a compare run
// that plays every option in turn.
const FIRST_FRAME_MS = 1500;

export function PlayableCard({
  gameOf,
  card,
  options,
}: {
  /** The game that a choice plays. */
  gameOf(option: Option): string;
  card: Option;
  /** The choices that can be played here. */
  options: Option[];
}) {
  // The option on screen: the card's own, or the one a compare run is playing.
  const [comparing, setComparing] = useState<number | null>(null);
  const [run, setRun] = useState(0);
  const [ended, setEnded] = useState(false);
  const shown = comparing === null ? card : options[comparing]!;
  const playableCount = options.filter(({ playable }) => playable !== undefined).length;

  const finish = () => {
    if (comparing !== null) {
      const next = nextCompare(options, comparing);
      if (next !== null) {
        setComparing(next);
        setRun((value) => value + 1);
        return;
      }
    }
    setEnded(true);
  };
  const restart = (compare: number | null) => {
    setComparing(compare);
    setEnded(false);
    setRun((value) => value + 1);
  };

  return (
    <div className="review-deck-playable">
      <PlayableSlice key={`${shown.id}:${run}`} gameId={gameOf(shown)} option={shown} onEnded={finish} />
      {comparing === null ? null : <p className="review-deck-playable-tag">{withoutLinks(shown.label)}</p>}
      {ended ? (
        <div className="review-deck-playable-ended">
          <GlassPlayButton
            className="review-deck-slice-replay"
            size="fab"
            aria-description={withoutLinks(card.label)}
            onClick={() => restart(null)}
          />
          {playableCount > 1 ? (
            <GlassOrb
              aria-label="Compare every option"
              className="review-deck-slice-replay"
              tone="go"
              size="fab"
              onClick={() => restart(nextCompare(options, -1))}
            >
              <Icon name="compare" />
            </GlassOrb>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// One slice: load the build, play for the option's seconds once the game is ready, then pause and report the end.
function PlayableSlice({ gameId, option, onEnded }: { gameId: string; option: Option; onEnded(): void }) {
  // The inbox refetches its Commands, so the slice keys on the playable's values rather than on the object.
  const { scenario, lead_in: leadIn, seconds, branch = 'main' } = option.playable!;
  const container = useRef<HTMLDivElement>(null);
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const [state, setState] = useState<GameFrameState['bridgeState']>('connecting');
  const [firstFrame, setFirstFrame] = useState(false);
  // An older build says it is ready and never that its first picture is there.
  useEffect(() => {
    if (state !== 'ready') return;
    const silent = setTimeout(() => setFirstFrame(true), FIRST_FRAME_MS);
    return () => clearTimeout(silent);
  }, [state]);
  const design = useQuery({ queryKey: ['design', gameId, branch], queryFn: () => getDesignSnapshot(gameId, branch) });
  const snapshot = design.data;
  const checkParams = new URLSearchParams();
  for (const [key, value] of Object.entries(
    playableParams({ scenario, seconds, ...(leadIn === undefined ? {} : { lead_in: leadIn }) }),
  ))
    checkParams.set(`p.${key}`, value);
  if (snapshot) checkParams.set('build', snapshot.buildId);
  if (snapshot) {
    checkParams.set('branch', branch);
    checkParams.set('rev', String(snapshot.rev));
  }
  const checkUrl = snapshot
    ? new URL(`/g/${encodeURIComponent(gameId)}/review-play-test?${checkParams}`, window.location.origin).href
    : undefined;
  const gate = useReviewPlayGate(gameId, checkUrl);

  useEffect(() => {
    const element = container.current;
    if (element === null || snapshot === undefined || !gate.checked) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: ReturnType<typeof mountGameFrame> | undefined;
    try {
      controller = mountGameFrame({
        container: element,
        gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
        gameId,
        buildId: snapshot.buildId,
        authenticatedAssets: true,
        mode: 'play',
        design: snapshot,
        params: playableParams({ scenario, seconds, ...(leadIn === undefined ? {} : { lead_in: leadIn }) }),
        onState: (next) => {
          setState(next.bridgeState);
          if (next.firstFrame === true) setFirstFrame(true);
          if (next.bridgeState !== 'ready' || timer !== undefined) return;
          // The keys go to the game while it plays, then back to the viewer once it pauses. Focus moves only when
          // the creator is in this viewer (or nowhere), and never scrolls.
          const viewer = element.closest<HTMLElement>('.review-viewer-root');
          const ours = () =>
            document.activeElement === null ||
            document.activeElement === document.body ||
            viewer?.contains(document.activeElement) === true;
          if (ours()) element.querySelector('iframe')?.focus({ preventScroll: true });
          timer = setTimeout(() => {
            controller?.pause();
            if (ours()) viewer?.focus({ preventScroll: true });
            ended.current();
          }, seconds * 1000);
        },
      });
    } catch {
      setState('error');
    }
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      controller?.dispose();
    };
  }, [gameId, leadIn, scenario, seconds, snapshot, gate.checked]);

  const { media } = option;
  return (
    <>
      <div className="review-deck-playable-frame" ref={container} />
      <FrameCover
        gameId={gameId}
        state={design.isError ? 'error' : state}
        words={design.isError ? undefined : gate.words}
        still={media && (mediaKindOf(media) === 'image' ? media.url : media.poster)}
        build={snapshot?.buildId}
        shown={firstFrame}
      />
    </>
  );
}
