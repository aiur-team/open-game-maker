type Logger = (line: Record<string, unknown>) => void;
const reported = new WeakMap<Logger, Map<string, number>>();

// Keep blocked outboxes discoverable without logging on every retry.
export function logSourceUnverified(log: Logger, kind: string, id: string): void {
  let recent = reported.get(log);
  if (!recent) {
    recent = new Map();
    reported.set(log, recent);
  }
  const now = Date.now();
  const last = recent.get(kind);
  if (last !== undefined && now - last < 60 * 60_000) return;
  recent.set(kind, now);
  log({ event: 'review_delivery_source_unverified', kind, id });
}
