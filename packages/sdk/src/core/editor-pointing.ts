import type { HostToGame } from '@ogm/contracts/bridge';
import type { EditorRing, GameInstance, HeldEnd, HeldMessage, HeldMove, HeldThing } from '@ogm/contracts/game';

import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';
import { createScreenTracker, projectPoint } from './screen-tracker.js';

type Pointing = Extract<HostToGame, { t: 'editor.project' | 'editor.track' | 'editor.hold' | 'editor.rings' }>;

/** Where the editor may point at the game. */
export const pointingSupport = <D, S>(instance: GameInstance<D, S>) => ({
  ...(instance.worldToScreen ? { screenTracking: true } : {}),
  ...(instance.drawHeld ? { heldDrawing: true } : {}),
});

/** Answers what the editor asks about points of the frame: the floor there, placed things, their rings, and the held thing. */
export function createEditorPointing(send: SendEnvelope) {
  const track = createScreenTracker(send);
  const hold = createHeldThings(send);
  return <D, S>(runtime: RuntimeImpl<D, S>, envelope: Pointing): void => {
    if (envelope.t === 'editor.track') return track(runtime, envelope.payload.ids);
    if (envelope.t === 'editor.hold') return hold(runtime, envelope.payload, envelope.id);
    if (envelope.t === 'editor.rings') {
      const drawn = drawRings(runtime.instance, envelope.payload.rings as EditorRing[]);
      return void send('editor.ringsDrawn', { drawn }, envelope.id);
    }
    send('editor.projected', projectPoint(runtime.instance, envelope.payload), envelope.id);
  };
}

/** A run has no rings, not even for the frame until the editor takes them away. */
export const clearRings = <D, S>({ instance }: RuntimeImpl<D, S>) => void drawRings(instance, []);

/** Whether the game draws them. One that says no, or fails at it, is left with none: the editor shows its own. */
function drawRings<D, S>(instance: GameInstance<D, S>, rings: readonly EditorRing[]): boolean {
  if (!instance.drawRings || !instance.worldToScreen) return false;
  try {
    if (instance.drawRings(rings) === true) return true;
  } catch (error) {
    console.error(error);
  }
  if (rings.length) drawRings(instance, []);
  return false;
}

/** The editor repeats a still thing twice a second. This long without a word, it is gone. */
export const HELD_SILENCE_MS = 2_000;

/**
 * Answers `editor.hold`: finds the floor under the thing and whether it may stand there, and hands it to the game to
 * draw. The thing is taken away when the editor says so, when another one comes, and when the editor falls silent.
 */
function createHeldThings(send: SendEnvelope) {
  let current: { hold: number; thing: HeldThing; end(state: HeldEnd): void } | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;

  const leave = (state: HeldEnd) => {
    clearTimeout(silence);
    const last = current;
    current = undefined;
    last?.end(state);
  };
  const disposals = new WeakSet<object>();
  return <D, S>(runtime: RuntimeImpl<D, S>, message: HeldMessage, replyTo: string): void => {
    const { instance } = runtime;
    if (!disposals.has(runtime)) {
      disposals.add(runtime);
      runtime.addCleanup(() => leave('cancelled'));
    }
    if ('end' in message) {
      if (message.hold === current?.hold) leave(message.end as HeldEnd);
      return;
    }
    const move = message as HeldMove;
    if (current && current.hold !== move.hold) leave('cancelled');
    clearTimeout(silence);
    const { position, ok } = spot(instance, move);
    const thing: HeldThing = {
      prefab: move.prefab,
      ...(move.asset === undefined ? {} : { asset: move.asset }),
      ...(move.id === undefined ? {} : { id: move.id }),
      screen: { x: move.x, y: move.y },
      position,
      state: ok ? 'over' : 'refused',
    };
    current = { hold: move.hold, thing, end: (state) => void draw(instance, { ...thing, state }) };
    silence = setTimeout(() => leave('cancelled'), HELD_SILENCE_MS);
    send('editor.held', { drawn: draw(instance, thing), position, ok }, replyTo);
  };
}

function spot<D, S>(instance: GameInstance<D, S>, { x, y, prefab, check, grid }: HeldMove) {
  try {
    const found = instance.screenToWorld?.(x, y, prefab) ?? null;
    const position =
      found && grid ? (found.map((value) => snap(value, grid)) as NonNullable<HeldThing['position']>) : found;
    const ok = position !== null && (!check || (instance.validatePlacement?.(prefab, { position }).ok ?? false));
    return { position, ok };
  } catch (error) {
    console.error(error);
    return { position: null, ok: false };
  }
}

const snap = (value: number, grid: number) => Math.round(Math.round(value / grid) * grid * 1e6) / 1e6;

/** Whether the game draws it. A game that fails at it leaves the picture to the editor. */
function draw<D, S>(instance: GameInstance<D, S>, thing: HeldThing): boolean {
  try {
    return instance.drawHeld?.(thing) === true;
  } catch (error) {
    console.error(error);
    return false;
  }
}
