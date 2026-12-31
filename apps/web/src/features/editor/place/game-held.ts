import type { HeldEnd } from '@ogm/contracts/game';
import { useEffect, useRef } from 'react';

import { useEditorShell } from '../shell';
import type { PlaceCard } from './cards';
import { usePlacing } from './placing';
import type { PlaceTarget } from './target';

/** At most one message for each frame a screen draws, and no more than 60 a second on a faster screen. */
export const FRAME_MS = 15;
/** A still thing is said again, or the game takes it away (HELD_SILENCE_MS in the SDK). */
export const STILL_MS = 500;

/** The one thing the game holds for the creator now, and how to take it away. */
let holding: { id: number; release(end: HeldEnd): void } | undefined;
let holds = 0;
/** The number of another hold. A game tells one drag from the next by it. */
export const nextHold = () => (holds += 1);

/** Takes the thing from the game and brings the editor's picture back. */
function release(end: HeldEnd) {
  holding?.release(end);
  holding = undefined;
  if (usePlacing.getState().drawn) usePlacing.setState({ drawn: undefined });
}

/** For a drop: the game goes on holding the thing until the canvas has answered. Returns how to let it go then. */
export function keepHeld(): (end: HeldEnd) => void {
  const kept = holding;
  holding = undefined;
  return (end) => {
    kept?.release(end);
    /* Another drag may have begun meanwhile. */
    if (!holding) usePlacing.setState({ drawn: undefined });
  };
}

/**
 * While a card is dragged over a game that draws held things, or is in hand and aimed with the mouse, the keyboard or a
 * controller, hands it over once a frame. The game's answer is also whether the spot takes it. Off the canvas, and
 * whenever the card is put down without a drop, the game loses it.
 */
export function useGameHeld(target: PlaceTarget | undefined, card: PlaceCard | undefined) {
  const { editor } = useEditorShell();
  const aimed = usePlacing((state) => state.aim !== undefined);
  const latest = useRef({ target, stage: editor.compareRoot, frame: editor.frame });
  latest.current = { target, stage: editor.compareRoot, frame: editor.frame };
  const active = aimed && card !== undefined && !!target?.draws;
  useEffect(() => {
    if (!active) return;
    let request = 0;
    let live = true;
    let asking = false;
    let said: { at: number; aim: unknown; contents: unknown } | undefined;
    const step = (now: number) => {
      request = requestAnimationFrame(step);
      const { aim, held, landing, spot } = usePlacing.getState();
      const { target: canvas, stage, frame } = latest.current;
      if (!card || !aim || !canvas?.hold || landing) return;
      const { contents } = canvas;
      /* Outside the game's picture there is nothing to hand over, and nothing to wait for. */
      const takeAway = () => {
        release('cancelled');
        said = undefined;
        if (spot?.x !== aim.x || spot.y !== aim.y || spot.place) usePlacing.setState({ spot: { ...aim, contents } });
      };
      /* Only a drag leaves the game's picture: without one the card is aimed inside it. */
      const over = held && document.elementFromPoint(aim.x, aim.y);
      if (held && (!over || !stage?.contains(over))) return takeAway();
      if (asking || (said && now - said.at < FRAME_MS)) return;
      if (said && said.aim === aim && said.contents === contents && now - said.at < STILL_MS) return;
      const id = holding?.id ?? nextHold();
      const answer = canvas.hold(card, aim, id);
      if (!answer) return takeAway();
      holding ??= { id, release: (end) => frame?.releaseThing?.(id, end) };
      said = { at: now, aim, contents };
      asking = true;
      answer.then(
        ({ drawn, ...spot }) => {
          asking = false;
          if (live && holding?.id === id) usePlacing.setState({ drawn, spot: { ...spot, ...aim, contents } });
        },
        () => {
          asking = false;
          if (live) usePlacing.setState({ drawn: false, spot: { ...aim, contents } });
        },
      );
    };
    request = requestAnimationFrame(step);
    return () => {
      live = false;
      cancelAnimationFrame(request);
      release('cancelled');
    };
  }, [active, card]);
}
