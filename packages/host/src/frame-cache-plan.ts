import type { CachePlan } from '@ogm/contracts/assets';

type WarmupPlan = Pick<CachePlan, 'version' | 'entries' | 'totals'>;

/** Older bundled SDKs use the ready and stream phases to warm a cache the frame cannot keep. */
export function withoutCacheWarmup(body: ArrayBuffer): ArrayBuffer {
  let plan: WarmupPlan | null;
  try {
    plan = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as WarmupPlan | null;
  } catch {
    return body;
  }
  if (plan?.version !== 1 || !Array.isArray(plan.entries) || !plan.totals) return body;

  // Prepare only reads ready and stream. Group loads still use the URLs, IDs and per-tier phases.
  let changed = false;
  for (const entry of plan.entries) {
    if (entry?.phase === 'boot') continue;
    if (entry?.phase !== 'ready' && entry?.phase !== 'stream') return body;
    entry.phase = 'boot';
    changed = true;
  }
  if (!changed) return body;

  // Check the fields we rewrite. The SDK validates the rest of the plan as usual.
  if (!plan.totals.desktop || !plan.totals.mobile || !plan.totals.low) return body;
  for (const totals of Object.values(plan.totals)) {
    if (
      !totals ||
      ![totals.boot, totals.ready, totals.stream].every(
        (total) => total && [total.bytes, total.files].every((value) => Number.isSafeInteger(value) && value >= 0),
      )
    )
      return body;
    totals.boot.bytes += totals.ready.bytes + totals.stream.bytes;
    totals.boot.files += totals.ready.files + totals.stream.files;
    totals.ready.bytes = 0;
    totals.ready.files = 0;
    totals.stream.bytes = 0;
    totals.stream.files = 0;
  }
  return new TextEncoder().encode(JSON.stringify(plan)).buffer;
}
