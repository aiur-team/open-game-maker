import type { GameManifest } from '@ogm/contracts/browser';

import { assignableKey } from './control-keys';

const directions = ['up', 'down', 'left', 'right'];

/** Every action a key can drive: the bound ones, the missing directions of a bound stick and unbound buttons. */
export function mappableActions(
  actions: GameManifest['inputs']['actions'],
  defaults: Record<string, string>,
): string[] {
  const names = [...new Set(Object.entries(defaults).flatMap(([key, action]) => (key === 'Escape' ? [] : [action])))];
  for (const [action, kind] of Object.entries(actions)) {
    if (kind === 'button' && !names.includes(action)) names.push(action);
    if (kind !== 'stick') continue;
    const all = directions.map((direction) => `${action}.${direction}`);
    const last = names.reduce((found, name, index) => (all.includes(name) ? index : found), -1);
    if (last >= 0) names.splice(last + 1, 0, ...all.filter((name) => !names.includes(name)));
  }
  return names;
}

/** The player's stored keys, or the game's defaults when what is stored no longer fits the game. */
export function loadBindings(
  gameId: string,
  defaults: GameManifest['controlBindings'],
  actions: GameManifest['inputs']['actions'] = {},
  reserved: readonly string[] = [],
): Record<string, string> {
  if (!defaults) return {};
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`ogm.controls.${gameId}`) ?? 'null');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ...defaults };
    const entries = Object.entries(value);
    if (
      entries.some(
        ([key, action]) => typeof action !== 'string' || (defaults[key] !== action && !assignableKey(key, reserved)),
      )
    )
      return { ...defaults };
    /* Each default keeps all its keys; an action with none may have gained one. */
    const left = entries.map(([, action]) => action as string);
    for (const action of Object.values(defaults)) {
      const index = left.indexOf(action);
      if (index < 0) return { ...defaults };
      left.splice(index, 1);
    }
    const unbound = new Set(mappableActions(actions, defaults));
    for (const [key, action] of Object.entries(defaults)) if (key !== 'Escape') unbound.delete(action);
    if (!left.every((action) => unbound.delete(action))) return { ...defaults };
    return Object.fromEntries(entries) as Record<string, string>;
  } catch {
    return { ...defaults };
  }
}
