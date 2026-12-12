import type { GmTestHooks, SaveData } from '@ogm/contracts/game';
import type { ActionFrame } from '@ogm/contracts/input';

const stepMs = 1000 / 60;
const integer = (value: unknown): value is number => Number.isSafeInteger(value);
const natural = (value: unknown): value is number => integer(value) && value >= 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function frame(value: unknown): value is ActionFrame {
  return (
    object(value) &&
    value.playerIndex === 0 &&
    natural(value.tick) &&
    ['keyboard', 'pointer', 'touch', 'gamepad'].includes(String(value.source)) &&
    (value.cancelPending === undefined || typeof value.cancelPending === 'boolean') &&
    object(value.actions) &&
    Object.entries(value.actions).length <= 32 &&
    Object.entries(value.actions).every(
      ([action, input]) =>
        action.length > 0 &&
        action.length <= 32 &&
        (typeof input === 'boolean' || finite(input) || (object(input) && finite(input.x) && finite(input.y))),
    )
  );
}

export function createNativeReplay(raw: unknown) {
  if (
    !object(raw) ||
    raw.version !== 1 ||
    !object(raw.meta) ||
    raw.meta.replayable !== true ||
    !natural(raw.meta.seed) ||
    raw.meta.seed > 0xffff_ffff ||
    !Array.isArray(raw.keyframes) ||
    !Array.isArray(raw.inputs) ||
    raw.inputs.length > 100_000
  )
    throw new TypeError('Invalid Mini replay record');
  const first: unknown = raw.keyframes[0];
  if (!object(first) || !natural(first.tick) || !Object.prototype.hasOwnProperty.call(first, 'state')) {
    throw new TypeError('Mini replay needs a first state keyframe');
  }
  const { seed } = raw.meta;
  const startTick = first.tick;
  const rng = first.rngState;
  if (rng !== undefined && (!object(rng) || !natural(rng.seed) || rng.seed > 0xffff_ffff || !integer(rng.state))) {
    throw new TypeError('Invalid Mini replay RNG state');
  }
  const inputs = raw.inputs
    .map((input: unknown) => {
      if (!object(input) || !frame(input.frame) || input.tick !== input.frame.tick)
        throw new TypeError('Invalid Mini replay input');
      return input.frame;
    })
    .filter((input) => input.tick > startTick)
    .sort((left, right) => left.tick - right.tick);
  let tick = startTick;
  let position = 0;
  let hooks: GmTestHooks | undefined;

  return {
    start(next: GmTestHooks, version: number) {
      if (hooks) return;
      const snapshot = first.state;
      const saved =
        object(snapshot) &&
        natural(snapshot.saveSchemaVersion) &&
        Object.prototype.hasOwnProperty.call(snapshot, 'data');
      const save = saved ? (snapshot as SaveData<unknown>) : { saveSchemaVersion: version, data: snapshot };
      next.restore(save, tick);
      next.setSeed(seed, rng as Parameters<GmTestHooks['setSeed']>[1]);
      hooks = next;
      Reflect.set(globalThis, 'render_game_to_text', () => JSON.stringify(next.renderGameToText()));
    },
    turn() {
      if (!hooks) return;
      tick += 1;
      while (inputs[position]?.tick === tick) hooks.inject(inputs[position++]!);
      hooks.renderAt(tick * stepMs);
    },
  };
}
