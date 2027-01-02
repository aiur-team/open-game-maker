export type WorkerBuild = {
  ticket: string;
  title: string;
  percent: number | null;
  /** `failed` when the server could not read the percent, unlike one that nobody has reported yet. */
  source?: 'daemon' | 'report' | 'workpad' | 'unknown' | 'failed';
  /** The agent's last report is over 30 minutes old: the number stays, muted (#3934). */
  old?: boolean;
  etaSeconds: number | null;
  startedAt?: string;
  elapsedSeconds?: number;
  state?: string;
  running?: boolean;
  /** When the worker last did something; set while it works and nobody has said lately at which step (#5195). */
  activeAt?: string;
  phase?: string;
  /** One plain line on where the ticket stands (aiur's live activity or summary). */
  last?: string;
  /** Derived from the ticket's blockers and hold labels; shown beside its state, never as a state of its own. */
  blocked?: boolean;
  held?: boolean;
  /** Set on open work that only the Tasks list reads (#4028), with the task whose window it opens, if any. */
  listed?: { kind: 'ticket' | 'pull'; gameTitle: string; opens?: { ticket: string; title: string } };
};

export function combinedPercent(workers: readonly WorkerBuild[]): number | null {
  return workers.length && workers.every((worker) => worker.percent !== null)
    ? Math.round(workers.reduce((sum, worker) => sum + worker.percent!, 0) / workers.length)
    : null;
}
