import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { isTyping, keyTarget, openModals } from '../../../lib/input';
import { useCanvasView, type PagePoint } from '../canvas-view';
import { useEditorShell } from '../shell';
import { FARTHEST, useGameView } from './game-view';
import type { Pinch, Press } from './press';

type View = { x: number; y: number; zoom: number };
type Size = { width: number; height: number };

const HOME: View = { x: 0, y: 0, zoom: 1 };
const MAX_ZOOM = 4;
/** How far out a game's own camera goes. The picture on the page never gets smaller than it is. */
const MIN_ZOOM = 0.25;
/** Let go this near to where it started, the picture goes back there. */
const NEAR_HOME_PX = 16;
/** What an arrow key moves, as a part of the stage, and what + and - zoom by. */
const KEY_PAN = 0.1;
const KEY_ZOOM = 1.25;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The game moves its own camera, and not the page the picture. */
const isInGame = () => useCanvasView.getState().inGame !== undefined;

/**
 * Any part of the picture can come to the middle of the stage, so also what the panel covers, and it goes no further. A
 * game's own camera does: only the game knows where its level ends.
 */
export function bounded({ x, y, zoom }: View, { width, height }: Size): View {
  if (isInGame()) {
    /* Less than the bridge takes, by what the zoom adds about the middle. */
    const far = FARTHEST - MAX_ZOOM;
    return { zoom, x: clamp(x, -far * width, far * width), y: clamp(y, -far * height, far * height) };
  }
  return {
    zoom,
    x: clamp(x, width / 2 - width * zoom, width / 2),
    y: clamp(y, height / 2 - height * zoom, height / 2),
  };
}

/** Zooms about a point of the stage, which stays where it is. */
export function zoomed(view: View, by: number, { x, y }: PagePoint, size: Size): View {
  const zoom = clamp(view.zoom * by, isInGame() ? MIN_ZOOM : 1, MAX_ZOOM);
  const grown = zoom / view.zoom;
  return bounded({ zoom, x: x - (x - view.x) * grown, y: y - (y - view.y) * grown }, size);
}

const between = (first: PagePoint, second: PagePoint) => ({
  x: (first.x + second.x) / 2,
  y: (first.y + second.y) / 2,
  apart: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
});

const see = (view: View) => useCanvasView.setState(view);
/** Moves the picture by this many page pixels. */
export const panBy = ({ x, y }: PagePoint, stage: Size) => {
  const view = useCanvasView.getState();
  see(bounded({ zoom: view.zoom, x: view.x + x, y: view.y + y }, stage));
};
const isNearHome = ({ x, y, zoom }: View) => zoom === 1 && Math.hypot(x, y) < NEAR_HOME_PX;
/** All the way out, the picture is back where it was. A game's own camera goes on from there. */
const seeZoomed = (view: View) => see(isInGame() ? (isNearHome(view) ? HOME : view) : view.zoom === 1 ? HOME : view);
/** Hand pressed again: a game's own camera, which can be anywhere, is back where it was. */
export const seeHome = () => {
  if (isInGame()) see(HOME);
};

/**
 * Moves the game's picture and not the game: a press pans, two fingers pinch, and the wheel zooms about the mouse, with
 * whichever tool. A game that can moves its own camera instead. The picture is back where it was once the canvas closes
 * or the game plays.
 */
export function useHand(surface: RefObject<HTMLElement | null>) {
  const { editor } = useEditorShell();
  const x = useCanvasView((view) => view.x);
  const y = useCanvasView((view) => view.y);
  const zoom = useCanvasView((view) => view.zoom);
  const inGame = useCanvasView((view) => view.inGame !== undefined);
  const stage = editor.compareRoot;
  useLayoutEffect(() => {
    const picture = stage?.querySelector<HTMLElement>('.game-frame');
    if (!picture) return;
    const away = !inGame && (x !== 0 || y !== 0 || zoom !== 1);
    picture.style.transformOrigin = away ? '0 0' : '';
    picture.style.transform = away ? `translate(${x}px, ${y}px) scale(${zoom})` : '';
  }, [stage, x, y, zoom, inGame]);
  useLayoutEffect(
    () => () => {
      const picture = stage?.querySelector<HTMLElement>('.game-frame');
      if (picture) picture.style.transform = picture.style.transformOrigin = '';
      see(HOME);
    },
    [stage],
  );
  useGameView(editor.frame, stage);

  const size = () => stage?.getBoundingClientRect() ?? new DOMRect();
  const view = (): View => useCanvasView.getState();
  const onStage = ({ x, y }: PagePoint) => ({ x: x - size().left, y: y - size().top });
  const settle = () => {
    if (isNearHome(view())) see(HOME);
  };

  useEffect(() => {
    const element = surface.current;
    if (!element || !stage) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = stage.getBoundingClientRect();
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      const about = { x: event.clientX - box.left, y: event.clientY - box.top };
      seeZoomed(zoomed(useCanvasView.getState(), Math.exp(-pixels / 400), about, box));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [stage, surface]);

  return {
    press(from: PagePoint): Press {
      return {
        drag() {
          const start = view();
          return {
            move: (at) => see(bounded({ ...start, x: start.x + at.x - from.x, y: start.y + at.y - from.y }, size())),
            end: settle,
            cancel: settle,
          };
        },
      };
    },
    pinch(first: PagePoint, second: PagePoint): Pinch {
      const start = view();
      const held = between(first, second);
      return {
        move(one, other) {
          const now = between(one, other);
          const grown = zoomed(start, now.apart / held.apart, onStage(held), size());
          see(bounded({ ...grown, x: grown.x + now.x - held.x, y: grown.y + now.y - held.y }, size()));
        },
        end: () => seeZoomed(view()),
      };
    },
    /** Moves the picture by an arrow key, or zooms with + and -. False where the key has nothing left to do. */
    key(key: string): boolean {
      const { width, height } = size();
      const middle = { x: width / 2, y: height / 2 };
      const step = {
        ArrowLeft: [KEY_PAN * width, 0],
        ArrowRight: [-KEY_PAN * width, 0],
        ArrowUp: [0, KEY_PAN * height],
        ArrowDown: [0, -KEY_PAN * height],
      }[key];
      const now = view();
      if (step) see(bounded({ ...now, x: now.x + step[0]!, y: now.y + step[1]! }, size()));
      else if (key === '+' || key === '=') seeZoomed(zoomed(now, KEY_ZOOM, middle, size()));
      else if (key === '-') seeZoomed(zoomed(now, 1 / KEY_ZOOM, middle, size()));
      const next = view();
      return next.x !== now.x || next.y !== now.y || next.zoom !== now.zoom;
    },
  };
}

/** Buttons use Space themselves, for a creator who came to them by keyboard. */
export const PRESSED = 'button, a[href], summary, [role="button"], [role="switch"], [role="tab"], [role="checkbox"]';

/** Space held is Hand for as long as it is held. */
export function useSpaceHand(): void {
  const { tool, setTool } = useEditorShell();
  const latest = useRef(tool);
  latest.current = tool;
  useEffect(() => {
    let before: string | undefined;
    let byKeyboard = false;
    const back = () => {
      if (before !== undefined && latest.current === 'hand') setTool(before);
      before = undefined;
    };
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || event.key.startsWith('Arrow')) byKeyboard = true;
      if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (before === undefined) {
        if (event.defaultPrevented || event.repeat || isTyping(event)) return;
        if (byKeyboard && keyTarget(event)?.closest(PRESSED)) return;
        if (openModals().length) return;
        before = latest.current;
        setTool('hand');
      }
      event.preventDefault();
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== ' ' || before === undefined) return;
      event.preventDefault();
      back();
    };
    const pointer = () => void (byKeyboard = false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('blur', back);
    return () => {
      back();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('blur', back);
    };
  }, [setTool]);
}
