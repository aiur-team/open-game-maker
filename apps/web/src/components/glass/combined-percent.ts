/**
 * Minerals and Gas as one figure (#4035): halfway between the two shares left. When only one is known it stands alone,
 * so its reader has to name it; null when neither is known.
 */
export function combinedPercent(minerals: number | null, gas: number | null): number | null {
  if (minerals === null) return gas;
  if (gas === null) return minerals;
  return Math.round((minerals + gas) / 2);
}
