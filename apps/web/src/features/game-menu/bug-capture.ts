import type { ReplayRecord } from '@gm/host';

export type BugCapture = { label: string; image: string; fallback?: boolean };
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
