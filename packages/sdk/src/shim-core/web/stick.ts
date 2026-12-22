/** A push shorter than this holds no direction. */
export const STICK_DEADZONE = 0.3;
// A digital pad has eight directions: a stick axis is held when the push is past
// the deadzone and within 67.5 degrees of it, so each sector spans 45 degrees.
const SECTOR = Math.sin(Math.PI / 8);

/** The directions a digital pad would hold for this stick position. */
export function stickDirections(stick: { x: number; y: number }) {
  const magnitude = Math.hypot(stick.x, stick.y);
  const edge = magnitude < STICK_DEADZONE ? Infinity : magnitude * SECTOR;
  return { up: -stick.y > edge, down: stick.y > edge, left: -stick.x > edge, right: stick.x > edge };
}
