/**
 * Playtest human input: a game bot presses the controls the way a person's thumbs do, so its runs stand in for a
 * player's. A stick that turns at a thumb's pace (ease-in, wobble), attack taps at an uneven rhythm, a hold-to-charge
 * helper, and a reaction queue that acts on a telegraph only once it has been on screen for a human reaction time.
 * Deterministic: every random draw comes from the `random` the game passes (a seeded stream), in call order.
 */

export type Random = () => number;
export type Range = readonly [min: number, max: number];

export interface Stick {
  x: number;
  y: number;
}

const DT = 1 / 60;
const between = (random: Random, [min, max]: Range) => min + random() * (max - min);

export interface ThumbStickOptions {
  random: Random;
  /** Seconds a tick. Default 1/60. */
  dt?: number;
  /** Radians a second the thumb can swing the stick round. Default 9. */
  turnRate?: number;
  /** How fast the push eases toward the wanted strength, per second. Default 12. */
  easeIn?: number;
  /** How fast the push fades when the thumb lets go, per second. Default 8. */
  letGo?: number;
  /** Size of the random drift added to the angle each tick, in radians. Default 0.04. */
  wobble?: number;
  /** Below this push the stick reads as centred. Default 0.12. */
  deadzone?: number;
  /** World direction (unit dx, dz) to the stick vector the game's camera maps onto it. Default `{ x: dx, y: dz }`. */
  toStick?: (dx: number, dz: number) => Stick;
}

export interface ThumbStick {
  /** Push toward a world direction this tick; a zero direction or power lets the stick fall back to centre. */
  steer(dx: number, dz: number, power?: number): void;
  /** The stick vector to send this tick. */
  read(): Stick;
}

/** A walk stick worked by a thumb. Call `steer` once a tick, then `read`. */
export function createThumbStick(options: ThumbStickOptions): ThumbStick {
  const dt = options.dt ?? DT;
  const turnRate = options.turnRate ?? 9;
  const easeIn = options.easeIn ?? 12;
  const letGo = options.letGo ?? 8;
  const drift = options.wobble ?? 0.04;
  const deadzone = options.deadzone ?? 0.12;
  const toStick = options.toStick ?? ((dx: number, dz: number) => ({ x: dx, y: dz }));
  let angle = 0;
  let power = 0;
  let wobble = 0;
  return {
    steer(dx, dz, push = 1) {
      if ((!dx && !dz) || push <= 0) {
        power = Math.max(0, power - dt * letGo);
        return;
      }
      const want = Math.atan2(dz, dx);
      const delta = Math.atan2(Math.sin(want - angle), Math.cos(want - angle));
      angle += Math.sign(delta) * Math.min(Math.abs(delta), turnRate * dt);
      power += (push - power) * Math.min(1, dt * easeIn);
      wobble += (options.random() - 0.5) * drift;
      wobble *= 0.97;
    },
    read() {
      if (power < deadzone) return { x: 0, y: 0 };
      const a = angle + wobble;
      const stick = toStick(Math.cos(a), Math.sin(a));
      return { x: stick.x * power, y: stick.y * power };
    },
  };
}

export interface TapperOptions {
  random: Random;
  dt?: number;
  /** Seconds between one tap and the next, drawn fresh each tap. Default [0.2, 0.36]. */
  gap?: Range;
}

export interface Tapper {
  /** Wants a tap this tick: true on the press tick, false on the release tick after it and while waiting. */
  tap(tick: number): boolean;
  /** The button is up (the bot stopped attacking). */
  release(): void;
  /** Starts the rhythm over (a new floor whose clock restarts). */
  reset(): void;
  readonly down: boolean;
}

/** Attack taps at an uneven human rhythm, never held across ticks. */
export function createTapper(options: TapperOptions): Tapper {
  const dt = options.dt ?? DT;
  const gap = options.gap ?? [0.2, 0.36];
  let down = false;
  let next = 0;
  return {
    tap(tick) {
      if (down) {
        down = false;
        return false;
      }
      if (tick < next) return false;
      next = tick + Math.round(between(options.random, gap) / dt);
      down = true;
      return true;
    },
    release() {
      down = false;
    },
    reset() {
      down = false;
      next = 0;
    },
    get down() {
      return down;
    },
  };
}

export interface ChargeHoldOptions {
  /** Seconds the game needs the button held for a full charge. */
  seconds: number;
  dt?: number;
  /** Extra seconds a person holds past full charge before letting go. Default 0.05. */
  margin?: number;
}

export interface ChargeHold {
  /** Hold this tick: true while the button stays down, false on the tick it is let go (the charge fires). */
  hold(): boolean;
  /** Let go without finishing (the bot turned to something else). */
  cancel(): void;
  /** True while a charge is building. */
  readonly charging: boolean;
}

/** Hold a button down until a charge is full, then let go. */
export function createChargeHold(options: ChargeHoldOptions): ChargeHold {
  const dt = options.dt ?? DT;
  const margin = options.margin ?? 0.05;
  let ticks = 0;
  return {
    hold() {
      ticks += 1;
      const down = ticks * dt < options.seconds + margin;
      if (!down) ticks = 0;
      return down;
    },
    cancel() {
      ticks = 0;
    },
    get charging() {
      return ticks > 0;
    },
  };
}

export interface ReactionQueueOptions {
  random: Random;
  dt?: number;
  /** A person's reaction time in seconds, drawn once per bot. Default [0.2, 0.32]. */
  delay?: Range;
  /** Seconds after a telegraph starts during which the bot still acts on it. Default 1.5. */
  window?: number;
  /** Seconds after which a telegraph is dropped from the queue. Default 2. */
  forget?: number;
}

export type TelegraphId = string | number;

export interface ReactionQueue {
  /** Telegraphs on screen this tick (a wind-up, a charge glow): each new one starts its reaction clock. */
  see(tick: number, ids: Iterable<TelegraphId>): void;
  /** True once this telegraph has been on screen for the reaction time, and not past the window. */
  noticed(id: TelegraphId, tick: number): boolean;
  /** Empties the queue (a new floor whose clock restarts). */
  reset(): void;
  /** The reaction time in ticks. */
  readonly ticks: number;
  /** The reaction time in milliseconds, for the run report. */
  readonly ms: number;
}

/** A reaction delay between a telegraph appearing and the bot acting on it. Draws one random number now. */
export function createReactionQueue(options: ReactionQueueOptions): ReactionQueue {
  const dt = options.dt ?? DT;
  const ticks = Math.round(between(options.random, options.delay ?? [0.2, 0.32]) / dt);
  const window = Math.round((options.window ?? 1.5) / dt);
  const forget = Math.round((options.forget ?? 2) / dt);
  const queue: { id: TelegraphId; tick: number }[] = [];
  return {
    see(tick, ids) {
      for (const id of ids)
        if (!queue.some((entry) => entry.id === id && tick - entry.tick < window)) queue.push({ id, tick });
      while (queue.length && tick - (queue[0]?.tick ?? tick) > forget) queue.shift();
    },
    noticed: (id, tick) =>
      queue.some((entry) => entry.id === id && tick - entry.tick >= ticks && tick - entry.tick < window),
    reset() {
      queue.length = 0;
    },
    ticks,
    ms: Math.round(ticks * dt * 1000),
  };
}
