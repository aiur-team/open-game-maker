import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/host-buttons';
import type { ActionFrame, HostBinding, HostControlSet } from '@ogm/contracts/input';

import { bindControlSet } from '../../../host/src/binding.js';
import { GamepadPoller, type ActionKinds, type StandardPad } from '../../../host/src/gamepad.js';
import { applyEvdevEvent, profileById, resolveConfirm, standardPadFromEvdev } from '../../../host/src/input-profile.js';

type Position = 'up' | 'down' | 'confirm' | 'back';

export function createMiniInput(options: {
  read: () => Int32Array;
  setPadMask: (mask: number) => void;
  getPads: () => readonly (StandardPad | null)[];
  now: () => number;
  frame: (frame: ActionFrame) => void;
  system: (button: 'pause' | 'back' | 'power') => void;
  menu: (position: Position) => void;
}) {
  const profile = profileById('miyoo-mini-flip')!;
  const keyboard = { held: new Set<number>() };
  const edges = new Set<HostButton>();
  let rawMask = 0;
  let observingMenu = false;
  let ready = false;
  let power = false;
  let backEnabled = false;
  let confirmSetting: Parameters<typeof resolveConfirm>[1];
  const pads = () => options.getPads().slice(0, 1);
  const poller = new GamepadPoller({
    getGamepads: pads,
    raf: () => 0,
    cancelRaf: () => undefined,
    now: options.now,
    onSystemButton: (button) => {
      if (ready && !observingMenu) options.system(button);
    },
  });
  poller.onFrame((frame) => {
    if (ready) options.frame(frame);
  });
  poller.setMode('edit');

  function systemButtons() {
    const pause: HostButton[] = [profile.system.pause];
    if (profile.system.home) pause.push(profile.system.home);
    poller.setSystemButtons({ pause, ...(backEnabled && profile.system.back ? { back: profile.system.back } : {}) });
  }
  systemButtons();

  return {
    bind(actions: ActionKinds, set?: HostControlSet, explicit?: Partial<Record<string, HostBinding>>) {
      const bound = bindControlSet({ actions, set, profile, explicit, confirmSetting });
      poller.setMapping(bound.mapping, bound.actions, true, false);
    },
    setConfirm(value: typeof confirmSetting) {
      confirmSetting = value;
    },
    setBack(enabled: boolean) {
      backEnabled = enabled;
      systemButtons();
    },
    setReady(value: boolean) {
      ready = value;
      poller.setMode(value && !observingMenu ? 'play' : 'edit');
    },
    setMenu(show: boolean) {
      observingMenu = show;
      poller.setMode(!show && ready ? 'play' : 'edit');
    },
    poll(at: number): void {
      const raw = options.read();
      for (let index = 0; index + 1 < raw.length; index += 2) {
        const code = raw[index]!;
        const value = raw[index + 1]!;
        if (code === 116) {
          if (value === 1 && !power) options.system('power');
          power = value !== 0;
        } else applyEvdevEvent(keyboard, { type: 1, code, value });
      }
      if (raw.length) {
        const pad = standardPadFromEvdev(profile, keyboard);
        const mask = pad.buttons.reduce((bits, button, index) => bits | (button.pressed ? 1 << index : 0), 0);
        if (mask !== rawMask) options.setPadMask(mask);
        rawMask = mask;
      }
      const pad = pads()[0];
      const pressed = HOST_BUTTONS.filter((_button, index) => pad?.buttons[index]?.pressed);
      if (observingMenu) {
        const confirm = resolveConfirm(profile, confirmSetting);
        const back = confirm === 'east' ? 'south' : 'east';
        const candidates: Array<[HostButton, Position]> = [
          ['up', 'up'],
          ['down', 'down'],
          [confirm, 'confirm'],
          [back, 'back'],
        ];
        for (const [button, role] of candidates) {
          if (pressed.includes(button) && !edges.has(button)) {
            options.menu(role);
            break;
          }
        }
      }
      edges.clear();
      for (const button of pressed) edges.add(button);
      poller.poll(at);
    },
  };
}
