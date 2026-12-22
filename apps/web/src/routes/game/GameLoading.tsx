import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { gameRootMode } from '../../app/screen';
import './game.css';
import './game-loading.css';

/** An answer within this time shows no loader. */
const FAST_ANSWER_MS = 400;
/** One wait goes from the account check to the game's own, so the loader does not start again in between. */
const wait = { began: 0, left: -Infinity };

export function LoadingLine() {
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const now = performance.now();
    if (now - wait.left > 100) wait.began = now;
    line.current!.style.animationDelay = `${Math.round(FAST_ANSWER_MS + wait.began - now)}ms`;
    return () => {
      wait.left = performance.now();
    };
  }, []);
  return (
    <p ref={line} className="game-loading-line" role="status">
      Loading…
    </p>
  );
}

/** The game screen while nobody has said yet whether this person may open its editor. */
export function GameLoading() {
  return (
    <section className="game-screen" aria-label="Play and edit">
      <LoadingLine />
    </section>
  );
}

/** The account check on a game's own address. Play keeps the empty screen that its loading art starts from. */
export function GameAccountLoading() {
  const { pathname, search } = useLocation();
  return gameRootMode(pathname, search) === 'play' ? null : <GameLoading />;
}
