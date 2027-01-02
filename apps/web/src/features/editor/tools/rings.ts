import { useEffect, useRef, useState } from 'react';

import type { EditorRing } from '@ogm/contracts/game';

import { BOX_PX, movedPlace, useCanvasView } from '../canvas-view';
import type { GameFrameController } from '../frame';
import { FRAME_MS } from '../place/game-held';
import { useEditorShell, type EditorSize } from '../shell';

const NONE: ReadonlySet<string> = new Set();

/** A color of the page as #rrggbb, however its style sheet writes it. */
function hex(color: string): string {
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) return color;
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = pen.getImageData(0, 0, 1, 1).data;
  return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

/** How big the editor's own ring is before Hand zooms, and its line: glass-editor-canvas.css says it, and only there. */
function ringLook(state: EditorRing['state'], size: EditorSize): Omit<EditorRing, 'id' | 'state' | 'at'> {
  const box = document.createElement('div');
  const ring = document.createElement('div');
  box.className = 'ent';
  box.style.width = box.style.height = `${BOX_PX[size]}px`;
  ring.className = 'selring';
  if (state !== 'selected') ring.dataset[state] = 'true';
  box.append(ring);
  /* There and gone again before the page is drawn. */
  document.querySelector('.ev-canvas')?.append(box);
  const { width, height } = ring.getBoundingClientRect();
  const { borderTopColor, borderTopWidth } = getComputedStyle(ring);
  const look = { width, height, line: parseFloat(borderTopWidth), color: hex(borderTopColor) };
  box.remove();
  return look;
}

/**
 * Tells the game each new list of rings, at most once a frame and one at a time. `drawn` hears whose rings the game
 * has: a ring it was not told of yet, or did not draw, is the editor's to show.
 */
function followRings(
  frame: GameFrameController,
  list: () => EditorRing[],
  drawn: (next: (now: ReadonlySet<string>) => ReadonlySet<string>) => void,
) {
  const nothing = '[]';
  let said = nothing;
  let at = -Infinity;
  let asking = false;
  let request = 0;
  let live = true;
  const clear = () => void frame.drawRings?.([])?.catch(() => {});
  const look = () => {
    if (live && !asking && frame.supports?.('rings')) request ||= requestAnimationFrame(tell);
  };
  const tell = (now: number) => {
    request = 0;
    if (now - at < FRAME_MS) return look();
    const rings = list();
    const key = JSON.stringify(rings);
    if (key === said) return;
    const answer = frame.drawRings?.(rings);
    if (!answer) return;
    [said, at, asking] = [key, now, true];
    const ids = new Set(rings.map(({ id }) => id));
    drawn((now) => (now.size ? new Set([...now].filter((id) => ids.has(id))) : now));
    void answer
      .catch(() => {
        /* It can still have drawn them, only too late to say so. */
        clear();
        return false;
      })
      .then((ok) => {
        asking = false;
        if (!live) return;
        drawn(() => (ok ? ids : NONE));
        look();
      });
  };
  return {
    look,
    stop() {
      live = false;
      cancelAnimationFrame(request);
      if (said !== nothing) clear();
      drawn(() => NONE);
    },
  };
}

/**
 * Has a game that can do so draw the rings of these things itself, behind what stands on its floor. Returns whose rings
 * it has drawn, which the editor then leaves out.
 */
export function useGameRings(things: readonly { id: string; thing: { locked?: boolean } }[]): ReadonlySet<string> {
  const { editor, size } = useEditorShell();
  const { compareRoot, frame } = editor;
  const [drawn, setDrawn] = useState(NONE);
  const looks = useRef(new Map<EditorRing['state'], ReturnType<typeof ringLook>>());
  const list = (): EditorRing[] => {
    const { held, inGame = 1, places, refused } = useCanvasView.getState();
    return things.map(({ id, thing: { locked } }) => {
      const state = locked ? 'locked' : refused ? 'refused' : 'selected';
      const plain = looks.current.get(state) ?? ringLook(state, size);
      looks.current.set(state, plain);
      /* Through a camera that came closer, a ring is as much bigger as its thing. */
      const { width, height, line } = plain;
      const look = { ...plain, width: width * inGame, height: height * inGame, line: line * inGame };
      const place = held?.ids.includes(id) ? places.get(id) : undefined;
      return { id, state, ...(held && place ? { at: movedPlace(compareRoot, place, held) } : {}), ...look };
    });
  };
  const latest = useRef(list);
  const rings = useRef<ReturnType<typeof followRings>>(undefined);
  useEffect(() => {
    if (!frame) return;
    const following = followRings(frame, () => latest.current(), setDrawn);
    rings.current = following;
    const stop = useCanvasView.subscribe(following.look);
    return () => {
      stop();
      following.stop();
      rings.current = undefined;
    };
  }, [frame]);
  useEffect(() => {
    latest.current = list;
    looks.current.clear();
    rings.current?.look();
  });
  return drawn;
}
