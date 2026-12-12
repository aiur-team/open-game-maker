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
  let attempts = 0;
  while (attempts < 16) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    attempts += 1;
    if (!active()) return undefined;
    const next = await capture(false);
    if (!active()) return undefined;
    if (next && next.capturedAt === undefined) return undefined;
    if (next?.capturedAt !== undefined) {
      if (previousAt === undefined) {
        previousAt = next.capturedAt;
        attempts = 0;
      } else if (next.capturedAt > previousAt) return next.image;
      else if (next.capturedAt < previousAt) return undefined;
    }
  }
  return undefined;
}
