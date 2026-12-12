import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/host-buttons';

import {
  applyEvdevEvent,
  profileById,
  resolveConfirm,
  standardPadFromEvdev,
  type StandardPad,
} from '../../../host/src/input-profile.js';

export type ConfirmSetting = 'auto' | 'east' | 'south';
export type PlayerButton = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'start';
const directions = ['up', 'down', 'left', 'right'] as const;

export function createPlayerInput(
  read: () => Int32Array,
  getPad: () => StandardPad | null | undefined,
  setMask: (mask: number) => void,
  profileId: string | null,
) {
  const profile = profileById(profileId ?? '') ?? profileById('miyoo-mini-flip')!;
  const keys = { held: new Set<number>() };
  let held = new Set<HostButton>();
  let repeating: HostButton | undefined;
  let repeatAt = 0;

  return {
    confirm: (setting: ConfirmSetting) => resolveConfirm(profile, setting),
    poll(now: number, setting: ConfirmSetting): PlayerButton | undefined {
      const events = read();
      for (let i = 0; i + 1 < events.length; i += 2) {
        applyEvdevEvent(keys, { type: 1, code: events[i]!, value: events[i + 1]! });
      }
      if (events.length) {
        const mask = standardPadFromEvdev(profile, keys).buttons.reduce(
          (bits, button, index) => bits | (button.pressed ? 1 << index : 0),
          0,
        );
        setMask(mask);
      }
      const pad = getPad();
      const before = held;
      held = new Set(HOST_BUTTONS.filter((_button, index) => pad?.buttons[index]?.pressed));
      const confirm = resolveConfirm(profile, setting);
      const back = confirm === 'east' ? 'south' : 'east';
      const edge = (button: HostButton) => held.has(button) && !before.has(button);
      if (edge(back)) return 'back';
      if (edge(confirm)) return 'confirm';
      if (edge('start')) return 'start';

      const direction = directions.find(edge) ?? directions.find((button) => held.has(button));
      if (!direction || direction !== repeating) {
        repeating = direction;
        repeatAt = now + 400;
        return direction;
      }
      if (now < repeatAt) return undefined;
      repeatAt = now + 100;
      return direction;
    },
  };
}
