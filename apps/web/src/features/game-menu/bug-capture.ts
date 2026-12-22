import type { ReplayRecord } from '@gm/host';

export type BugCapture = { label: string; image: string; fallback?: boolean };
export type BugReplay = ReplayRecord;
/** A report whose delivery is not confirmed. It outlives the sheet, so closing the form never loses what was typed. */
export type UnsentBug = {
  attempt: string;
  text: string;
  log: string;
  captures?: BugCapture[];
  replay?: Promise<BugReplay | undefined>;
};
/** Belongs to one game and session (`scope`), so another account never gets it. */
export type UnsentSlot = { scope: string; current: UnsentBug | undefined };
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
