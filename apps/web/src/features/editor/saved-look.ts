type Still = { image: string; capturedAt?: number };

/** Older SDKs expose only their sampled report ring; require a new sample after applying the saved look. */
export async function captureSavedLook(
  capture: (fresh: boolean) => Promise<Still | undefined>,
  active: () => boolean,
  freshSupported = false,
): Promise<string | undefined> {
  const fresh = await capture(true);
  if (!active()) return undefined;
  if (fresh) return fresh.image;
  if (freshSupported) return undefined;

  const before = await capture(false);
  if (!active() || (before && before.capturedAt === undefined)) return undefined;
  let previousAt = before?.capturedAt;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (!active()) return undefined;
    const next = await capture(false);
    if (!active()) return undefined;
    if (next && next.capturedAt === undefined) return undefined;
    if (next?.capturedAt !== undefined) {
      if (previousAt !== undefined && next.capturedAt > previousAt) return next.image;
      previousAt = next.capturedAt;
    }
  }
  return undefined;
}
