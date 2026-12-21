// One booked fal call from fal3d.py's ledger, for Resources by context (#3050).
export type FalCall = { endpoint: string | null; usd: number; jobId: string | null; bookedDate: string | null };

// Anything this large is not a fal price; it reads as unknown rather than overflowing the micro-dollar range.
export const MAX_USD = 1_000_000;

export const falPrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < MAX_USD;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function falCall(value: unknown): FalCall | null {
  if (!isObject(value) || !falPrice(value.usd)) return null;
  return {
    endpoint:
      typeof value.endpoint === 'string' && /^[a-z0-9][a-z0-9/_\-.]{0,180}$/iu.test(value.endpoint)
        ? value.endpoint
        : null,
    usd: value.usd,
    jobId: typeof value.job_id === 'string' && /^j_[a-f0-9-]{36}$/u.test(value.job_id) ? value.job_id : null,
    // The ledger writes local wall time. Keep its calendar day without inventing a time zone.
    bookedDate: typeof value.when === 'string' ? (/^\d{4}-\d{2}-\d{2}(?=T)/u.exec(value.when)?.[0] ?? null) : null,
  };
}

// The ledger's calls and its own stop; null when any call is unreadable, so the whole reading is unknown.
export function falLedger(value: unknown): { calls: FalCall[]; stopUsd: number | null } | null {
  if (!isObject(value) || !Array.isArray(value.calls)) return null;
  const calls = value.calls.map(falCall);
  if (!calls.every((call) => call !== null)) return null;
  return { calls, stopUsd: falPrice(value.stop_usd) && value.stop_usd > 0 ? value.stop_usd : null };
}
