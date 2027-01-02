import type { Changelog } from './preview.js';

export type PublishMode = 'automatic' | 'backfill';

/** What `publish` is told about the release it makes. */
export type PublishInput = {
  gameId: string;
  buildId: string;
  actor: string;
  changelog?: Changelog;
  rev?: number;
  requireListed?: boolean;
  mode?: PublishMode;
  expectedReleaseId?: string | null;
  activeJobId?: string;
  /** Somebody decided about the held build (#4868). */
  evenHeld?: boolean;
  /** Those of a save that waited for a check; otherwise the ones finished now. */
  scenes?: string | null;
};
