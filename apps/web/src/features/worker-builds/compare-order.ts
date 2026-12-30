/* Stands in for `@aiur/group-build-order/compareOrder` (aiur-team/aiur#10292) until its reviewed commit is pinned; then
   this file becomes that import, with the package's own types. */

/** A game, the observed revision of its plan, and who may read it. `grant` is never a credential. */
type Pin = { project: string; revision: string; grant: string };

export type RankedOrder = Pin & {
  observedMs: number;
  /** `needs` null: not known. An empty list: known to need nothing. */
  rows: { id: string; rank: number; needs: string[] | null; closed?: boolean }[];
  evidence?: Pin & { observedMs: number; landed: string[]; live: string[] };
};

export type OrderReader = Pin & { readable: string[]; asOfMs: number; maxAgeMs: number };

/** `on` is there only for a prerequisite this reader may see. */
type Gap = {
  ticket: string;
  on?: string;
  reason: 'missing prerequisite' | 'unknown prerequisites' | 'restricted prerequisite';
};
type Hold = { ticket: string; on: string; reason: 'stale evidence' | 'closed without landing evidence' | 'unverified' };
type Counted = {
  revision: string;
  observedMs: number;
  evidenceObservedMs: number | null;
  stale: boolean;
  counts: { input: number; output: number };
  rows: { id: string; rank: number; closed: boolean | null; delivery: 'unknown' | 'landed' | 'live' }[];
  conflicts: {
    ticket: string;
    on: string;
    reason: 'prerequisite ranked later' | 'prerequisite later in tie';
  }[];
};

export type OrderResult =
  | (Counted & { kind: 'compared'; waves: string[][] | null; holds: readonly (Gap | Hold)[] })
  | (Counted & { kind: 'cycle'; cycle: string[]; gaps: Gap[]; waves: null; holds?: readonly (Gap | Hold)[] })
  | { kind: 'denied' }
  | { kind: 'invalid' };

export type CompareOrder = (order: RankedOrder, reader: OrderReader | null) => OrderResult;

/** No reviewed package is pinned yet, so there is nothing to call. */
export const compareOrder: CompareOrder | undefined = undefined;
