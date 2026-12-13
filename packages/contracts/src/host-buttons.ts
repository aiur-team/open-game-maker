/** Positional names in W3C standard gamepad button order. */
export const HOST_BUTTONS = [
  'south',
  'east',
  'west',
  'north',
  'l1',
  'r1',
  'l2',
  'r2',
  'select',
  'start',
  'l3',
  'r3',
  'up',
  'down',
  'left',
  'right',
  'menu',
] as const;
export type HostButton = (typeof HOST_BUTTONS)[number];
