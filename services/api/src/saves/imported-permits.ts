type ActiveImports = { total: number; users: Map<string, number> };
const instances = new WeakMap<object, ActiveImports>();
const MAX_ACTIVE_IMPORTS = 4;

/** Limit memory-intensive snapshot processing across the instance and per signed-in user. */
export function acquireImportedSavePermit(instance: object, userId: string): (() => void) | undefined {
  let active = instances.get(instance);
  if (!active) {
    active = { total: 0, users: new Map() };
    instances.set(instance, active);
  }
  if (active.total >= MAX_ACTIVE_IMPORTS || (active.users.get(userId) ?? 0) >= 2) return undefined;
  active.total += 1;
  active.users.set(userId, (active.users.get(userId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active.total -= 1;
    const remaining = (active.users.get(userId) ?? 1) - 1;
    if (remaining) active.users.set(userId, remaining);
    else active.users.delete(userId);
  };
}
