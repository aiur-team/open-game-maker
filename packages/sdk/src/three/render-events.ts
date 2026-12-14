/** Notify samplers within the same browser task as a Three render. */
const listeners = new Set<() => void>();

export function onThreeRender(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyThreeRender(): void {
  for (const listener of listeners) listener();
}
