/** Compact elapsed time since a review was posted, "now" in its first minute. Invalid dates have no age. */
export function reviewAge(postedAt: string | undefined, now = Date.now()): string | undefined {
  if (!postedAt) return undefined;
  const posted = Date.parse(postedAt);
  if (!Number.isFinite(posted)) return undefined;
  const minutes = Math.max(0, Math.floor((now - posted) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
