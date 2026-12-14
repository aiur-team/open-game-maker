/** A screen part's bounds in game-frame CSS pixels. */
export type PartBounds = { x: number; y: number; w: number; h: number };
export type PartMap = Record<string, PartBounds>;

/** Expose current bounds to capture tools. Call the returned function when the screen unmounts. */
export function reportParts(getParts: () => PartMap): () => void {
  const target = window as Window & { __gmParts?: () => PartMap };
  target.__gmParts = getParts;
  return () => {
    if (target.__gmParts === getParts) delete target.__gmParts;
  };
}
