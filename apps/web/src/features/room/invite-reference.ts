/** An app invite URL or a four-digit code, safe to append to the shared join route. */
export function roomInviteReference(input: string): string | undefined {
  const value = input.trim();
  if (/^[0-9]{4}$/.test(value)) return value;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || url.username || url.password || url.search || url.hash) return;
    return /^\/join\/([A-Za-z0-9_-]+)$/.exec(url.pathname)?.[1];
  } catch {
    return undefined;
  }
}
