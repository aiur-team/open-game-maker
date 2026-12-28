import type { HostToGame, Patch } from '@ogm/contracts/bridge';
import type { PlacementResult, SaveData } from '@ogm/contracts/game';

import { STEP_MS } from './clock.js';
import type { RngState } from './rng.js';
import type { RuntimeImpl } from './runtime.js';
import { projectPoint } from './screen-tracker.js';

type Place = Extract<HostToGame, { t: 'editor.start' }>['payload']['at'];
export type Moment<S> = { save: SaveData<S>; rng: RngState; tick: number; accumulatorMs: number };

const refused = (reason: unknown): PlacementResult => ({ ok: false, reason: String(reason).slice(0, 200) });

export function captureMoment<D, S>(active: RuntimeImpl<D, S>): Moment<S> {
  if (active.instance.canSaveNow?.() === false) throw new Error('game state is not safe to save');
  return {
    save: structuredClone(active.instance.serialize()),
    rng: active.rng.snapshot(),
    tick: active.clock.tick,
    accumulatorMs: active.clock.alpha * STEP_MS,
  };
}

/** `design` is what changed since the moment, which its state may hold in the old form. */
export function restoreMoment<D, S>(
  active: RuntimeImpl<D, S>,
  { save, rng, tick, accumulatorMs }: Moment<S>,
  design?: { doc: D; patches: Patch[] },
): void {
  active.clock.reset(tick, accumulatorMs);
  active.instance.restore(structuredClone(save));
  active.rng.restore(rng);
  if (design) active.instance.applyDesign(structuredClone(design.doc), structuredClone(design.patches));
  active.hooks.resetHistory();
}

/** "Again" and "play from here". After either the run is not the player's own, so nothing is saved until a reload. */
export function createEditorMoments<D, S>(options: {
  getDesign: () => D;
  /** Why there is no such test now: a room, or the arena, which has a reset of its own. */
  blocked: () => string | undefined;
  onRestored: () => void;
}) {
  let marked: Moment<S> | undefined;
  let patches: Patch[] | undefined;
  let moved = false;

  function toMark(active: RuntimeImpl<D, S>): PlacementResult {
    if (!active.instance.rewinds) return refused('This game cannot go back to a moment');
    if (!marked) return refused('No moment is marked');
    moved = true;
    active.discardPendingInput();
    restoreMoment(active, marked, patches && { doc: options.getDesign(), patches });
    options.onRestored();
    return { ok: true };
  }

  function toPlace(active: RuntimeImpl<D, S>, at: { x: number; y: number }): PlacementResult {
    if (!active.instance.playFrom) return refused('This game cannot start from a place');
    if (active.mode !== 'edit') return refused('Stop the game first');
    const { position } = projectPoint(active.instance, at);
    if (!position) return refused('Nothing to stand on there');
    const before = moved;
    moved = true;
    const result = active.instance.playFrom(position);
    if (result.ok) return { ok: true };
    moved = before;
    return refused(result.reason);
  }

  return {
    get savesOff(): boolean {
      return moved;
    },
    recordDesign(changes: readonly Patch[]): void {
      /* A whole document comes without patches, and is a change too. */
      if (marked) patches = [...(patches ?? []), ...structuredClone(changes)];
    },
    /** A new run began: the last one's moment is no "again" of this one. */
    forget(): void {
      marked = undefined;
    },
    mark(active: RuntimeImpl<D, S>): PlacementResult {
      const reason =
        options.blocked() ?? (active.instance.rewinds ? undefined : 'This game cannot go back to a moment');
      if (reason) return refused(reason);
      try {
        marked = captureMoment(active);
        patches = undefined;
        return { ok: true };
      } catch (error) {
        return refused(error);
      }
    },
    start(active: RuntimeImpl<D, S>, at: Place): PlacementResult {
      const reason = options.blocked();
      if (reason) return refused(reason);
      try {
        return at === 'mark' ? toMark(active) : toPlace(active, at as { x: number; y: number });
      } catch (error) {
        return refused(error);
      }
    },
  };
}
