import { useEffect, useRef } from 'react';

import { GlassButton } from '../../components/glass';
import { STUDIO_AWAY, studioAway } from '../../lib/api/client';
import { useLocalNetworkWords } from '../../features/live-preview/local-network';
import { PlayLinkMessage } from '../play/PlayScreen';
import { playLinkDenial } from '../play/api';
import { GameStill, type LoadingGame } from './LoadingLayer';
import './play-failure.css';

/** What stopped the game, by the frame's error code. A refused change says so beside its setting. */
const REASONS: Record<string, string | undefined> = {
  'runtime-unsupported': 'This game isn’t available to play here yet.',
  'runtime-out-of-memory': 'This device doesn’t have enough memory to run this game.',
  'ready-timeout': 'The game took too long to start.',
  'first-frame-stalled': 'The game took too long to start.',
  'load-stalled': 'The game took too long to start.',
  'load-no-progress': 'The game took too long to start.',
  apply_failed: undefined,
};
/** What the game screen reloads once by itself, keeping the loading picture: a stall, or a frame whose page never came. */
export const RELOADED_ONCE = new Set([
  'frame-bootstrap',
  'ready-timeout',
  'first-frame-stalled',
  'load-stalled',
  'load-no-progress',
]);
/** Trying again would end the same way. */
const FINAL = new Set(['runtime-unsupported', 'runtime-out-of-memory']);

/**
 * Stands in for a game that did not start or stopped: its logo over its blurred thumbnail, what happened in plain words
 * and a way on. The page stays dark for a game the app knows nothing about.
 */
export function PlayFailure({
  game,
  code = '',
  accessError,
  editError,
  onRetry,
}: {
  game: LoadingGame;
  code?: string;
  /** Why the server did not hand over the game. A refusal reads as on the game's short address. */
  accessError?: unknown;
  /** Why the design being edited did not arrive. */
  editError?: unknown;
  onRetry(): void;
}) {
  const denial = playLinkDenial(accessError);
  /* While the same question is asked again there is no error, and the page stays as it is. */
  const lastError = useRef(editError);
  lastError.current = editError ?? lastError.current;
  const away = [accessError, lastError.current].some(studioAway);
  const reason = away ? STUDIO_AWAY : code in REASONS ? REASONS[code] : 'The game could not load.';
  const known = Boolean(game.title);
  /* What only the player can change. Once he has, the game starts by itself. */
  const note = useLocalNetworkWords(denial === 'unavailable' && !FINAL.has(code), 0);
  const held = useRef(note);
  useEffect(() => {
    if (held.current && !note) onRetry();
    held.current = note;
  }, [note, onRetry]);
  if (denial !== 'unavailable') return <PlayLinkMessage denial={denial} />;
  return (
    /* The words stand on the darkened thumbnail, so they keep the dark set in a light theme. */
    <div className="screen-error" role="alert" data-ogm-theme={known ? 'dark' : undefined}>
      {known ? <GameStill game={game} /> : null}
      {reason ? <p>{reason}</p> : null}
      {note ? <p>{note}</p> : null}
      {FINAL.has(code) ? null : (
        <GlassButton tone="go" onClick={onRetry}>
          Try again
        </GlassButton>
      )}
    </div>
  );
}
