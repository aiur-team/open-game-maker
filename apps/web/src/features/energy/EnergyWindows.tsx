import type { EnergyLevel, EnergySource, EnergyView } from '@ogm/contracts/browser';

import { WINDOW_LABELS } from './api';

export const LEVEL_LABELS: Record<EnergyLevel, string> = {
  healthy: 'Healthy',
  limited: 'Limited',
  critical: 'Critical',
  unknown: 'Unknown',
};

function Meter({
  label,
  usedPercent,
  note,
  unlimited = false,
}: {
  label: string;
  usedPercent: number | null;
  note?: string;
  unlimited?: boolean;
}) {
  return (
    <li className="energy-meter" data-known={usedPercent !== null}>
      <span>{label}</span>
      <span>
        {unlimited
          ? 'Unlimited'
          : usedPercent === null
            ? 'Unknown'
            : `${Math.round((100 - usedPercent) * 10) / 10}% left`}
      </span>
      <span className="energy-meter-bar" aria-hidden="true">
        <span style={{ width: `${usedPercent === null ? 0 : 100 - usedPercent}%` }} />
      </span>
      {note ? <small className="energy-meter-note">{note}</small> : null}
    </li>
  );
}

const HOUR_MS = 3_600_000;

export function age(observedAt: string, now = Date.now()): string {
  const elapsed = Math.max(0, now - Date.parse(observedAt));
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / 60_000)} min old`;
  const hours = Math.floor(elapsed / HOUR_MS);
  return hours < 48 ? `${hours} h old` : `${Math.floor(hours / 24)} d old`;
}

// The reset, how the reading is known, and its age when it is too old to count.
export function sourceNote(source: EnergySource, now = Date.now()): string {
  const parts: string[] = [];
  if (source.resetsAt) {
    const day = new Date(source.resetsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    parts.push(`resets ${day}`);
  }
  parts.push(source.basis);
  if (source.stale && source.observedAt) parts.push(age(source.observedAt, now));
  return parts.join(' · ');
}

function currentUsage(source: EnergySource): number | null {
  return source.stale || source.basis === 'unknown' ? null : source.usedPercent;
}

// Daily, weekly and monthly windows, then one line per provider reading.
export function EnergyWindows({ view }: { view: EnergyView }) {
  const sources = view.sources ?? [];
  const coding = sources.filter((source) => /^(claude|codex):/.test(source.id));
  const gas = sources.filter((source) => source.id === 'fal');
  const other = sources.filter((source) => !/^(claude|codex):/.test(source.id) && source.id !== 'fal');
  return (
    <ul className="energy-windows" data-level={view.level}>
      {view.weeklyJobs
        ? (['newGames', 'edits'] as const).map((kind) => {
            const bucket = view.weeklyJobs![kind];
            const used =
              bucket.limit === null || bucket.remaining === null
                ? null
                : bucket.limit === 0
                  ? 100
                  : Math.round(100 * (1 - bucket.remaining / bucket.limit));
            const reset = new Date(view.weeklyJobs!.resetsAt).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            });
            return (
              <Meter
                key={kind}
                label={kind === 'newGames' ? 'Interim new-game limit' : 'Interim edit limit'}
                usedPercent={used}
                unlimited={bucket.limit === null}
                note={
                  bucket.limit === null ? undefined : `${bucket.remaining} of ${bucket.limit} left · resets ${reset}`
                }
              />
            );
          })
        : null}
      <li>
        <img src="/resources/minerals.svg" alt="" width={24} height={24} /> Minerals
      </li>
      {coding.length ? (
        coding.map((source) => (
          <Meter key={source.id} label={source.label} usedPercent={currentUsage(source)} note={sourceNote(source)} />
        ))
      ) : (
        <Meter label="Coding-agent usage" usedPercent={null} note="unknown" />
      )}
      <li>
        <img src="/resources/gas.svg" alt="" width={24} height={24} /> Gas
      </li>
      <li>Actual paid API spend: Unknown</li>
      {gas.map((source) => (
        <Meter key={source.id} label={source.label} usedPercent={currentUsage(source)} note={sourceNote(source)} />
      ))}
      <li>Estimated overall build budget (includes reservations)</li>
      {view.windows.map(({ window, usedPercent }) => (
        <Meter key={window} label={WINDOW_LABELS[window]} usedPercent={usedPercent} note="estimate" />
      ))}
      {/* An API from before #1217 sends no sources. */}
      {other.length ? <li>Other provider limits</li> : null}
      {other.map((source) => (
        <Meter key={source.id} label={source.label} usedPercent={currentUsage(source)} note={sourceNote(source)} />
      ))}
    </ul>
  );
}
