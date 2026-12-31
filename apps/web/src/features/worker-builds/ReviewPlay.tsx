import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import { GlassSpinner } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { PlayShown } from './play-shown';
import './review-play.css';

const GROW: KeyframeAnimationOptions = { duration: 360, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const LIFT_MS = 120;

/** The box of the card's picture inside the stage, as the picture layer's own insets. */
function boxOf(from: HTMLElement, stage: HTMLElement): Keyframe | undefined {
  const card = from.getBoundingClientRect();
  const room = stage.getBoundingClientRect();
  if (!card.width || !card.height) return undefined;
  return {
    inset: [card.top - room.top, room.right - card.right, room.bottom - card.bottom, card.left - room.left]
      .map((side) => `${side}px`)
      .join(' '),
    borderRadius: getComputedStyle(from).borderRadius,
  };
}

export type ReviewPlayHandle = { leave(): Promise<void> };

/**
 * Plays a build straight from its card: the picture that was tapped grows into the stage while the game loads under it,
 * and shrinks back to its place on leaving.
 */
export function ReviewPlay({
  picture,
  from,
  handle,
  children,
}: {
  picture?: string;
  /** What was tapped. Without it the picture is there at once. */
  from?: HTMLElement | null;
  handle: Ref<ReviewPlayHandle>;
  children: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [grown, setGrown] = useState(false);
  const [shown, setShown] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const move = (back: boolean): Promise<void> => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const box = from?.isConnected && stage.current && !still ? boxOf(from, stage.current) : undefined;
    if (!box || !layer.current?.animate) return Promise.resolve();
    const options: KeyframeAnimationOptions = { ...GROW, direction: back ? 'reverse' : 'normal', fill: 'both' };
    const root = stage.current!.closest('.review-viewer-root');
    const ground = root?.animate([{ backgroundColor: 'transparent' }, {}], options);
    const growth = layer.current.animate([box, {}], options);
    return growth.finished.then(
      () => {
        if (back) return;
        growth.cancel();
        ground?.cancel();
      },
      () => undefined,
    );
  };
  useLayoutEffect(() => {
    let current = true;
    void move(false).then(() => current && setGrown(true));
    return () => {
      current = false;
    };
    // The picture grows once, when the game opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useImperativeHandle(handle, () => ({
    leave: async () => {
      if (leaving) return;
      if (grown && shown) {
        await layer.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], LIFT_MS).finished.catch(() => undefined);
      }
      setLeaving(true);
      await move(true);
    },
  }));
  const lifted = grown && shown && !leaving;
  return (
    <div className="review-play-stage" ref={stage}>
      <div className={`review-play-game${grown && !leaving ? '' : ' waits'}`}>
        <PlayShown value={() => setShown(true)}>{children}</PlayShown>
      </div>
      <div className={`review-play-picture${lifted ? ' lifted' : ''}`} ref={layer} aria-hidden={lifted || undefined}>
        {picture && <img {...apiMediaProps(picture)} alt="" />}
        {!shown && !leaving && <GlassSpinner label="Loading game" />}
      </div>
    </div>
  );
}
