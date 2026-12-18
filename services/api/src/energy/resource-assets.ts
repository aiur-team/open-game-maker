import type { ResourceAsset } from '@ogm/contracts';

import type { FalCall } from './fal-calls.js';

export function sharePercent(amount: number, total: number): number {
  return total === 0 ? 0 : Math.min(100, (amount / total) * 100);
}

function assetKind(endpoint: string): { kind: string; label: string } {
  if (/rigging/u.test(endpoint)) return { kind: 'rigging', label: 'Rigging' };
  if (
    /(^|\/)(?:meshy|hunyuan[-_]?3d|tripo[-_]?3d|trellis|sf3d|rodin|sam-3\/3d-(?:objects|body)(?:\/|$)|idol\/max(?:\/|$))|(?:image|text)[-_]to[-_]3d/u.test(
      endpoint,
    )
  )
    return { kind: 'models', label: '3D models' };
  if (/(?:image|text)[-_]to[-_]video/u.test(endpoint)) return { kind: 'video', label: 'Video' };
  if (/(?:image|text)[-_]to[-_]image|(^|\/)flux[-/]/u.test(endpoint)) return { kind: 'images', label: 'Images' };
  if (/(?:text[-_]to[-_]audio|music[-_]generation)/u.test(endpoint)) return { kind: 'audio', label: 'Audio' };
  return { kind: 'other', label: 'Other asset uses' };
}

// This ledger records charged generation requests, including ones that failed after submission.
export function resourceAssets(
  calls: FalCall[],
  limitUsd: number,
  jobs: Map<string, { title: string; context: string }>,
): ResourceAsset[] {
  const byKind = new Map<string, { label: string; usd: number; bookings: Array<{ call: FalCall; index: number }> }>();
  for (const [index, call] of calls.entries()) {
    const { kind, label } = assetKind(call.endpoint ?? '');
    const group = byKind.get(kind) ?? { label, usd: 0, bookings: [] };
    group.usd += call.usd;
    group.bookings.push({ call, index });
    byKind.set(kind, group);
  }
  return [...byKind]
    .map(([kind, { label, usd, bookings }]) => ({
      kind,
      label,
      provider: 'fal', // every recorded asset use is a fal ledger booking
      count: bookings.length,
      gasPercent: sharePercent(usd, limitUsd),
      items: bookings
        .sort((a, b) => (b.call.bookedDate ?? '').localeCompare(a.call.bookedDate ?? '') || b.index - a.index)
        .map(({ call, index }) => {
          const job = call.jobId ? jobs.get(call.jobId) : undefined;
          const endpoint = call.endpoint ?? 'Unknown generator';
          const detail = [job?.context, job ? endpoint : undefined, call.bookedDate].filter(Boolean).join(' · ');
          return {
            id: String(index),
            label: job?.title ?? endpoint,
            ...(detail ? { detail } : {}),
            gasPercent: sharePercent(call.usd, limitUsd),
          };
        }),
    }))
    .sort((a, b) => b.gasPercent - a.gasPercent);
}
