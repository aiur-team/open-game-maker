import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

import type { PagePoint } from '../canvas-view';
import { useOpenMap } from '../map/open-map';
import { useEditorShell } from '../shell';
import type { PlaceCard } from './cards';
import { keepHeld } from './game-held';
import { usePlacing } from './placing';
import type { PlaceTarget } from './target';

/** A finger rests on a card this long to lift it; before that it scrolls the cards. */
const LONG_PRESS_MS = 450;
/** A press that moves this far is a drag, or a finger's scroll. */
const DRAG_PX = 6;
/** From the spot a held thing is for to the middle of that thing, which is where a finger is. */
const HELD = {
  /** V2PlaceDrag. */
  game: { x: 19, y: 40 },
  /** V2SceneCrypt: clear of the cell and of what will stand on it. */
  map: { x: 17, y: 83 },
};

/** Follows one pointer over the whole page, until it lets go or something takes it away. Returns how to stop. */
function follow(
  pointerId: number,
  on: { move(at: PagePoint): void; up(at: PagePoint): void; cancel(): void; second(): void },
) {
  const events = new AbortController();
  const listen = <K extends keyof WindowEventMap>(
    type: K,
    handle: (event: WindowEventMap[K]) => void,
    capture = true,
  ) => window.addEventListener(type, handle, { signal: events.signal, capture });
  const mine = (use: (at: PagePoint) => void) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) use({ x: event.clientX, y: event.clientY });
  };
  listen('pointermove', mine(on.move));
  listen('pointerup', mine(on.up));
  listen('pointerdown', (event) => {
    if (event.pointerId !== pointerId) on.second();
  });
  listen('pointercancel', mine(on.cancel));
  // Captured, any element's blur would count, and a press takes the focus from another one.
  listen('blur', on.cancel, false);
  listen('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    on.cancel();
  });
  return () => events.abort();
}

/** The element the cards are in. The browser does not scroll it under a finger that carries a card, nor open its menu. */
function useStillCards(pressed: RefObject<(() => void) | undefined>, carried: RefObject<boolean>) {
  /* A ref of its own, because the cards can come later than the screen around them. */
  return useCallback(
    (element: HTMLDivElement) => {
      // Safari only asks listeners that were there before the finger.
      const scroll = (event: Event) => {
        if (pressed.current && carried.current) event.preventDefault();
      };
      const menu = (event: Event) => {
        if (pressed.current) event.preventDefault();
      };
      element.addEventListener('touchmove', scroll, { passive: false });
      element.addEventListener('contextmenu', menu);
      return () => {
        element.removeEventListener('touchmove', scroll);
        element.removeEventListener('contextmenu', menu);
      };
    },
    [pressed, carried],
  );
}

/**
 * Carries a card onto the canvas: a finger rests on it first, a mouse just drags it. A finger covers what it holds, so
 * the spot is above it; a mouse points at the spot. `onLift` runs just before a card comes off its place.
 */
export function useCardDrag(target: PlaceTarget | undefined, onLift?: () => void) {
  const { editor, setDragging } = useEditorShell();
  const [lifted, setLifted] = useState<string>();
  /** Ends the press that is going on, and puts down what it lifted. */
  const stop = useRef<() => void>(undefined);
  const dragged = useRef(false);
  const latest = useRef({ target, stage: editor.compareRoot });
  latest.current = { target, stage: editor.compareRoot };
  const cards = useStillCards(stop, dragged);
  useEffect(() => () => stop.current?.(), []);

  const press = (card: PlaceCard, event: ReactPointerEvent) => {
    stop.current?.();
    dragged.current = false;
    if (event.button !== 0 || !event.isPrimary || !target?.ready) return;
    const mouse = event.pointerType === 'mouse';
    const start = { x: event.clientX, y: event.clientY };
    let at: PagePoint = start;
    // Over the game a mouse would otherwise talk to the game.
    if (mouse) event.currentTarget.setPointerCapture?.(event.pointerId);
    usePlacing.setState({ near: card });

    const carry = () => {
      const from = HELD[useOpenMap.getState().map ? 'map' : 'game'];
      const aim = mouse ? at : { x: at.x - from.x, y: at.y - from.y };
      usePlacing.setState({ held: { x: aim.x + from.x, y: aim.y + from.y }, aim });
      return aim;
    };
    const lift = () => {
      onLift?.();
      if (!latest.current.target?.ready) return end();
      dragged.current = true;
      setLifted(card.id);
      setDragging(true);
      latest.current.target.pick(card);
      carry();
    };
    const timer = mouse ? undefined : setTimeout(lift, LONG_PRESS_MS);
    const end = () => {
      clearTimeout(timer);
      letGo();
      stop.current = undefined;
      usePlacing.setState({ near: undefined, held: undefined });
      if (!dragged.current) return;
      setLifted(undefined);
      setDragging(false);
    };
    const cancel = () => {
      end();
      if (dragged.current) latest.current.target?.putDown();
    };
    stop.current = cancel;
    const letGo = follow(event.pointerId, {
      move(to) {
        at = to;
        if (dragged.current) carry();
        else if (Math.hypot(at.x - start.x, at.y - start.y) < DRAG_PX) return;
        else if (mouse) lift();
        else end();
      },
      up(to) {
        if (!dragged.current) return end();
        at = to;
        const aim = carry();
        const over = document.elementFromPoint(aim.x, aim.y);
        const { target: canvas, stage } = latest.current;
        if (!canvas || !over || !stage?.contains(over)) return cancel();
        const release = keepHeld();
        end();
        const { card: carried } = usePlacing.getState();
        void canvas.land(aim).then((landed) => {
          release(landed ? 'dropped' : 'cancelled');
          if (!landed && usePlacing.getState().card === carried) canvas.putDown();
        });
      },
      cancel,
      second() {
        if (dragged.current && latest.current.target?.draws) cancel();
      },
    });
  };
  return {
    cards,
    /** The id of the card that is off its place. */
    lifted,
    press,
    /** The click that ends a drag is no tap. A keyboard's or a controller's click has no pointer. */
    tapped: (event: MouseEvent) => event.detail === 0 || !dragged.current,
  };
}
