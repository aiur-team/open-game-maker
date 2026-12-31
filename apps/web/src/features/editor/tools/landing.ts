import type { HeldEnd } from '@ogm/contracts/game';

import { BOX_PX, useCanvasView, type PagePoint } from '../canvas-view';
import type { NormalizedPoint } from '../canvas';
import { FRAME_MS, nextHold, STILL_MS } from '../place/game-held';
import type { EditorShell } from '../shell';

const refuse = (refused: boolean) => {
  if (useCanvasView.getState().refused !== refused) useCanvasView.setState({ refused });
};

/**
 * While a thing of the arena is carried, a game that draws held things shows it where it would land, and the thing's
 * ring is red where the game has no spot for it. `carried` says how far it is from its place and where in the picture.
 * Returns how to end it.
 */
export function showLanding(
  { editor: { frame }, size }: EditorShell,
  thing: { id: string; prefab: string; asset?: string },
  carried: () => { by: PagePoint; at?: NormalizedPoint },
): (end: HeldEnd) => void {
  const draws = frame?.drawsHeld?.() ?? false;
  const hold = nextHold();
  let holding = false;
  let asking = false;
  let live = true;
  let said: { at: number; by: PagePoint } | undefined;
  const release = (end: HeldEnd) => {
    if (holding) frame?.releaseThing?.(hold, end);
    holding = false;
    said = undefined;
  };
  const ask = (at: NormalizedPoint) => {
    const answer = draws ? frame?.holdThing?.({ hold, ...thing, ...at }) : undefined;
    if (answer) {
      holding = true;
      return answer.then(({ ok }) => ok);
    }
    return frame?.project(at.x, at.y, thing.asset ?? thing.prefab).then((position) => position !== null);
  };
  let request = 0;
  const step = (now: number) => {
    request = requestAnimationFrame(step);
    const { overTrash, zoom } = useCanvasView.getState();
    const { by, at } = carried();
    if (overTrash || !at) {
      release('cancelled');
      return refuse(!overTrash);
    }
    if (asking || (said && now - said.at < FRAME_MS)) return;
    if (said && said.by === by && (!holding || now - said.at < STILL_MS)) return;
    said = { at: now, by };
    asking = true;
    void ask(at)
      ?.catch(() => true)
      .then((ok) => {
        asking = false;
        /* Beside its own place, what the game finds in the way is the thing itself. */
        const away = Math.hypot(by.x, by.y) > (BOX_PX[size] * zoom) / 3;
        if (live && said) refuse(!ok && away);
      });
  };
  request = requestAnimationFrame(step);
  return (end) => {
    live = false;
    cancelAnimationFrame(request);
    release(end);
    refuse(false);
  };
}
