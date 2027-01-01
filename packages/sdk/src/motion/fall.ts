/** Something one can stand on and jump through from below. */
export interface Platform {
  /** Its middle. */
  x: number;
  /** Its top. */
  y: number;
  width: number;
}

/** A body seen from the side. `y` grows downwards, as on screen. */
export interface Falling {
  /** Its middle. */
  x: number;
  /** Its feet. */
  y: number;
  width: number;
  /** Its speed downwards; a jump makes it negative. */
  vy: number;
}

export interface FallWorld {
  /** What the speed grows by in a second. */
  gravity: number;
  platforms: readonly Platform[];
  /** Nothing falls below this height. */
  ground?: number;
}

/** Feet on a platform may be this far below its top, so a sum that rounds the wrong way doesn't drop anybody. */
const ROUNDING = 1e-6;

/** One step of falling and landing. Walking is the game's: change `x` before. */
export function fall(
  body: Falling,
  dt: number,
  { gravity, platforms, ground = Infinity }: FallWorld,
): { y: number; vy: number; grounded: boolean } {
  const vy = body.vy + gravity * dt;
  const y = body.y + vy * dt;
  if (vy < 0) return { y, vy, grounded: false };
  let floor = ground;
  for (const platform of platforms) {
    const isOver = Math.abs(body.x - platform.x) < (body.width + platform.width) / 2;
    if (isOver && body.y <= platform.y + ROUNDING && y >= platform.y) floor = Math.min(floor, platform.y);
  }
  return y >= floor ? { y: floor, vy: 0, grounded: true } : { y, vy, grounded: false };
}
