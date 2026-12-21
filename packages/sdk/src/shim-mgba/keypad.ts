import type { ActionFrame } from '@ogm/contracts';

// EmulatorJS uses libretro's joypad IDs, not the GBA hardware bit positions.
const buttons = { b: 0, select: 2, start: 3, up: 4, down: 5, left: 6, right: 7, a: 8, l: 10, r: 11 } as const;
type Button = keyof typeof buttons;
type Send = (player: number, button: number, value: number) => void;
// The GBA pad has eight directions: a stick axis is held when the push is past
// the deadzone and within 67.5 degrees of it, so each sector spans 45 degrees.
export const STICK_DEADZONE = 0.3;
const SECTOR = Math.sin(Math.PI / 8);

function stickDirections(stick: { x: number; y: number }): Record<string, boolean> {
  const magnitude = Math.hypot(stick.x, stick.y);
  if (magnitude < STICK_DEADZONE) return {};
  const edge = magnitude * SECTOR;
  return { up: -stick.y > edge, down: stick.y > edge, left: -stick.x > edge, right: stick.x > edge };
}

/** Translate a single seat's held actions into libretro button edges. */
export function createKeypad(send: Send, seat = 0, requireNeutralAfterRelease = false) {
  const held = new Set<Button>();
  const blocked = new Set<Button>();
  function release() {
    for (const button of held) {
      if (requireNeutralAfterRelease) blocked.add(button);
      send(0, buttons[button], 0);
    }
    held.clear();
  }
  return {
    accept(frame: ActionFrame) {
      if (frame.playerIndex !== seat) return;
      if (frame.cancelPending) {
        release();
        return;
      }
      const stick = frame.actions.move;
      const directions = typeof stick === 'object' ? stickDirections(stick) : {};
      for (const button of Object.keys(buttons) as Button[]) {
        const value = frame.actions[button] || directions[button];
        const pressed = value === true || (typeof value === 'number' && value > 0.5);
        if (!pressed) blocked.delete(button);
        if (pressed && blocked.has(button)) continue;
        if (pressed === held.has(button)) continue;
        if (pressed) held.add(button);
        else held.delete(button);
        send(0, buttons[button], pressed ? 1 : 0);
      }
    },
    release,
  };
}
