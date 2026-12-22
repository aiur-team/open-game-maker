import type { ActionFrame } from '@ogm/contracts';
import { createKeypad } from './keypad.js';

type Send = (player: number, button: number, value: number) => void;
/** Route START through host pause when the host can report menu-specific resume. */
export function createHostInput(send: Send, requestPause: () => void, hostMenu = true) {
  const keypad = createKeypad(send);
  let startHeld = false;
  let pulseTicks = 0;
  const releasePulse = () => {
    if (pulseTicks) send(0, 3, 0);
    pulseTicks = 0;
  };
  const acceptFrame = (frame: ActionFrame) => {
    if (frame.playerIndex !== 0) return;
    const pressed =
      frame.actions.start === true || (typeof frame.actions.start === 'number' && frame.actions.start > 0.5);
    if (hostMenu && pressed && !startHeld) requestPause();
    startHeld = pressed;
    keypad.accept(hostMenu ? { ...frame, actions: { ...frame.actions, start: false } } : frame);
  };
  const advancePulse = () => {
    if (pulseTicks && --pulseTicks === 0) send(0, 3, 0);
  };
  return {
    accept(frame: ActionFrame) {
      if (frame.playerIndex !== 0) return;
      advancePulse();
      acceptFrame(frame);
    },
    step(frames: readonly ActionFrame[] = []) {
      advancePulse();
      for (const frame of frames) acceptFrame(frame);
    },
    pause() {
      keypad.release();
      releasePulse();
    },
    menuResume() {
      if (hostMenu) {
        releasePulse();
        send(0, 3, 1);
        pulseTicks = 6;
      }
    },
    dispose() {
      keypad.release();
      releasePulse();
    },
  };
}
