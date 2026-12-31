/**
 * The scenes' light as the creator saved it, by the id a scene gives `createHd2d`. `boot` fills it from the design, and
 * a scene reads it whenever it starts: before the design arrives or after.
 */
let saved: Readonly<Record<string, unknown>> = {};
const followers = new Set<() => void>();

export function setSavedLights(next: Readonly<Record<string, unknown>>): void {
  saved = next;
  for (const follower of followers) follower();
}

export const savedLight = (id: string): unknown => (Object.hasOwn(saved, id) ? saved[id] : undefined);

/** Calls `follower` after each design, whether or not a light changed in it. */
export function followSavedLights(follower: () => void): () => void {
  followers.add(follower);
  return () => void followers.delete(follower);
}
