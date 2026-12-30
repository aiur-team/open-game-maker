import { useLayoutEffect, useRef } from 'react';

/* Its style is routes/game/game-loading.css, imported by GameLoading.tsx: an import here would move the game's styles in
   front of every other screen's (issue 4977). */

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

/** A whole screen that is not there yet. */
export function ScreenLoading() {
  return (
    <div className="screen-loading">
      <LoadingLine />
    </div>
  );
}
