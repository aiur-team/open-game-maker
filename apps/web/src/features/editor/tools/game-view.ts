import { useLayoutEffect } from 'react';

import type { EditorView } from '@ogm/contracts/game';

import { useCanvasView } from '../canvas-view';
import type { GameFrameController } from '../frame';

/** A game gets Hand's view at most this often. */
const VIEW_MS = 33;
/** In frames, as far as the bridge takes a pan. */
export const FARTHEST = 10_000;

const isHome = ({ pan: [x, y], zoom }: EditorView) => x === 0 && y === 0 && zoom === 1;

/** Hand's view in parts of the picture, about its middle, as the game takes it. */
function viewOf(picture: Element): EditorView {
  const { x, y, zoom } = useCanvasView.getState();
  const { width, height } = picture.getBoundingClientRect();
  const across = width ? x / width : 0;
  const down = height ? y / height : 0;
  return { pan: [across + (zoom - 1) / 2, down + (zoom - 1) / 2], zoom };
}

/** Sends the game each new view, the last one always, and its own view at the end. */
function followView(frame: GameFrameController, picture: HTMLElement) {
  let said: EditorView = { pan: [0, 0], zoom: 1 };
  let at = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let { width, height } = picture.getBoundingClientRect();
  const supported = () => frame.supports?.('camera') === true;
  const tell = () => {
    timer = undefined;
    const view = viewOf(picture);
    if (view.zoom === said.zoom && view.pan[0] === said.pan[0] && view.pan[1] === said.pan[1]) return;
    [said, at] = [view, performance.now()];
    frame.setView?.(view);
    useCanvasView.setState({ inGame: view.zoom });
  };
  const look = () => {
    if (!supported() || timer !== undefined) return;
    const wait = at + VIEW_MS - performance.now();
    if (wait <= 0) tell();
    else timer = setTimeout(tell, wait);
  };
  /* A game that starts has its own view, and one that played or fought took no other. */
  const again = () => {
    if (!supported()) return;
    picture.style.transform = picture.style.transformOrigin = '';
    said = { pan: [0, 0], zoom: 1 };
    if (useCanvasView.getState().inGame === undefined) useCanvasView.setState({ inGame: 1 });
    look();
  };
  again();
  const stops = [useCanvasView.subscribe(look), frame.onViewLost?.(again)];
  /* Turned or resized, the game still shows the same part of the level. */
  const resized =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => {
          const now = picture.getBoundingClientRect();
          const { inGame, x, y } = useCanvasView.getState();
          if (inGame !== undefined && width && height && (now.width !== width || now.height !== height))
            useCanvasView.setState({ x: (x * now.width) / width, y: (y * now.height) / height });
          ({ width, height } = now);
        });
  resized?.observe(picture);
  return () => {
    for (const stop of stops) stop?.();
    resized?.disconnect();
    clearTimeout(timer);
    if (!isHome(said)) frame.setView?.({ pan: [0, 0], zoom: 1 });
    if (useCanvasView.getState().inGame !== undefined)
      useCanvasView.setState({ x: 0, y: 0, zoom: 1, inGame: undefined });
  };
}

/** Has a game that can do so move its own camera with Hand, in place of its picture on the page. */
export function useGameView(frame: GameFrameController | undefined, stage: HTMLElement | null | undefined): void {
  useLayoutEffect(() => {
    const picture = stage?.querySelector<HTMLElement>('.game-frame');
    return frame && picture ? followView(frame, picture) : undefined;
  }, [frame, stage]);
}
