let latest: { ms: number; at: number } | undefined;

/** The server's time now, in whole milliseconds, by the answers so far, so a device whose own clock is wrong cannot make an old copy new. */
export function serverNow(): number | undefined {
  return latest && Math.ceil(latest.ms + performance.now() - latest.at);
}

/** Reads the time an answer was sent. One from a cache is older than that and never sets the time back. */
export function noteServerTime(headers: Headers): void {
  const sent = Date.parse(headers.get('date') ?? '');
  if (Number.isNaN(sent)) return;
  /* The header drops the milliseconds; without them something the server saw just now would lie in the future. */
  const ms = sent + 999 + (Number(headers.get('age')) || 0) * 1000;
  if (ms > (serverNow() ?? -Infinity)) latest = { ms, at: performance.now() };
}
