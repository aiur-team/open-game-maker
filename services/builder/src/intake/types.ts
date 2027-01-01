import type { Db, schema } from '@ogm/db';
import type { SkillPack } from '@ogm/game-repo-template';

import type { IssuesClient } from '../github/issues.js';
import type { EnsureResult, Fleet } from '../fleet/fleet.js';
import type { DaemonKey } from '../fleet/types.js';

export type FileResult =
  | { filed: true; issues: number[] }
  | { deferred: 'capacity' | 'github' | 'aiur' | 'triage' | 'stopped' }
  | { skipped: string }
  | { failed: 'preflight' | 'github'; reasons: string[] };

export type IntakeAlert = {
  code: 'preflight_failed' | 'github_failed' | 'spend_cap_failed' | 'nudge_failed' | 'sweep_failed';
  jobId: string;
  reasons: string[];
};

export type IntakeDeps = {
  db: Db;
  // A daemon is keyed by the game it builds: the key carries the game's slug and the instance repo it lives in.
  fleet:
    | Pick<Fleet, 'ensureDaemon'>
    | {
        ensureDaemon(key: DaemonKey, kind: 'new_game' | 'feature' | 'repair'): Promise<EnsureResult>;
      };
  issues: IssuesClient;
  // Who works the tickets this intake queues. Each job stores it, because its reservation settles by it (#3444).
  backend: NonNullable<typeof schema.jobs.$inferSelect.backend>;
  // Keyed by the daemon the game resolved to: its own, or the registered daemon its repository shares.
  // The work runner (#3428) passes a client with no aiur behind it: OGM's own reservation is the budget fence.
  aiurForGame: (daemonSlug: string) => Promise<{
    setSpendCap(id: string, usd: string): Promise<unknown>;
    refresh(): Promise<void>;
  }>;
  /** The one repository whose tickets the launcher starts. A game that lives elsewhere gets its tickets there. */
  queueRepo?: string;
  skillPack: SkillPack;
  plannerTicketLimit?: number;
  /** Host file naming the one QA test game whose first-playable child is filed to be worked, not parked (#3256). */
  qaFirstPlayableFile?: string;
  coreRepo?: string;
  /** Agents are stopped (#3721): nothing is filed, and the sweep tries again once they are back. */
  stopped?: () => boolean;
  failJob: (jobId: string) => void;
  cancelJob?: (jobId: string) => void;
  subscribeAdmitted?: (listener: (jobId: string) => void) => () => void;
  onJobChanged?: (event: { jobId: string; gameId: string; state: 'filed' | 'paused_budget' }) => void;
  alert?: (event: IntakeAlert) => void | Promise<void>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  sweepMs?: number;
};
