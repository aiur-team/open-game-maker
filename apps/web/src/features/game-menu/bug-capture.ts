import type { ReplayRecord } from '@gm/host';
import type { ReportStillOffset } from '@ogm/contracts';

export type BugCapture = { label: string; image: string; fallback?: boolean };
/** The moments a bug report asks the game for, newest first, with the label each still is stored under. */
export const BUG_STILLS: readonly (readonly [ReportStillOffset, string])[] = [
  [0, 'Now'],
  [5_000, '−5 s'],
  [10_000, '−10 s'],
  [15_000, '−15 s'],
];
/** How the sheet reads each label aloud. */
export const CAPTURE_NAMES: Readonly<Record<string, string>> = {
  Now: 'now',
  '−5 s': '5 seconds ago',
  '−10 s': '10 seconds ago',
  '−15 s': '15 seconds ago',
};
export type BugReplay = ReplayRecord;
/** `attempt` names one bug: a retry sends the same one, so it never files twice. */
export type FileBug = (
  text: string,
  log: string,
  attempt: string,
  captures?: BugCapture[],
  replay?: BugReplay,
  play?: { signal: AbortSignal },
) => Promise<{ jobId?: string }>;

/**
 * The screenshots a report sends. All of them go back as the captured array itself, and a subset keeps the captured
 * items: the game screen recognises either and files the report against the build it was opened on.
 */
export function keptCaptures(captures: BugCapture[], selected: ReadonlySet<string>): BugCapture[] {
  const kept = captures.filter(({ label }) => selected.has(label));
  return kept.length === captures.length ? captures : kept;
}
