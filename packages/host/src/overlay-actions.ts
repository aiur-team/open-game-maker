import type { ActionValue } from '@ogm/contracts/input';

/** Whether a control is pressed, pushed or tilted at all. */
export function isActive(value: ActionValue): boolean {
  return typeof value === 'boolean' ? value : typeof value === 'number' ? value !== 0 : value.x !== 0 || value.y !== 0;
}

/** Lets go of every control and answers whether any was held. */
export function releaseActions(actions: Record<string, ActionValue>): boolean {
  let active = false;
  for (const [action, value] of Object.entries(actions)) {
    active ||= isActive(value);
    actions[action] = typeof value === 'boolean' ? false : typeof value === 'number' ? 0 : { x: 0, y: 0 };
  }
  return active;
}
