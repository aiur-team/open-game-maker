import { HOST_BUTTONS } from '@ogm/contracts/input';
import type { InputProfile } from '@ogm/contracts/input-profile';

import type { Step } from '../qa/journey.js';

const deckPadId = 'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28de Product: 11ff)';

export type FakePadSpec = {
  id: string;
  allowed: number[];
  axes: 0 | 2 | 4;
  analogTriggers: boolean;
};

declare global {
  interface Window {
    __ogmPad?: {
      spec: FakePadSpec;
      set(buttons: number[], axes: number[]): void;
      release(): void;
      unplug(): void;
    };
  }
}

export function fakePadSpec(profile?: InputProfile): FakePadSpec {
  return {
    id: !profile ? 'QA standard gamepad' : profile.id === 'steam-deck' ? deckPadId : `OGM profile ${profile.id}`,
    allowed: HOST_BUTTONS.flatMap((button, index) =>
      !profile || profile.controls.buttons.includes(button) ? [index] : [],
    ),
    axes: profile?.controls.sticks === 0 ? 0 : profile?.controls.sticks === 1 ? 2 : 4,
    analogTriggers: profile?.controls.analogTriggers ?? true,
  };
}

/** Runs in Playwright's browser realm. Keep it self-contained for addInitScript and evaluate. */
export function installFakePad(spec: FakePadSpec): void {
  if (window.top !== window) return;
  const pad = {
    id: spec.id,
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: Array.from({ length: 4 }, () => 0),
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    vibrationActuator: null,
  };
  const set = (buttons: number[], axes: number[]) => {
    pad.timestamp = performance.now();
    for (const [index, button] of pad.buttons.entries()) {
      const pressed = spec.allowed.includes(index) && buttons.includes(index);
      Object.assign(button, { pressed, touched: pressed, value: pressed ? 1 : 0 });
    }
    for (let index = 0; index < pad.axes.length; index++) pad.axes[index] = index < spec.axes ? (axes[index] ?? 0) : 0;
  };
  const release = () => set([], []);
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => (pad.connected ? [pad, null, null, null] : []),
  });
  window.__ogmPad = {
    spec,
    set,
    release,
    unplug() {
      if (!pad.connected) return;
      release();
      pad.connected = false;
      window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
    },
  };
}

export function resolvePadStep(step: Extract<Step, { do: 'pad' }>, spec: FakePadSpec) {
  const name = spec.id.replace(/^OGM profile /u, '');
  const buttons = step.buttons.map((button) => {
    const index = typeof button === 'number' ? button : HOST_BUTTONS.indexOf(button);
    if (!spec.allowed.includes(index)) {
      throw new Error(`profile ${name} has no ${HOST_BUTTONS[index]} (button ${index})`);
    }
    return index;
  });
  const axis = step.axes.findIndex((value, index) => value !== 0 && index >= spec.axes);
  if (axis >= 0) throw new Error(`profile ${name} has no analog stick (axis ${axis})`);
  return { buttons, axes: step.axes };
}

export function profileContext(profile: InputProfile) {
  return {
    ...(profile.screen ? { viewport: { width: profile.screen.w, height: profile.screen.h } } : {}),
    deviceScaleFactor: 1,
    hasTouch: profile.controls.touch,
    isMobile: false,
  };
}
