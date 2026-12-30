type Pin = {
    project: string;
    revision: string;
    grant: string;
};
type Ticket = {
    id: string;
    rank: number;
    needs: readonly string[] | null;
    closed?: boolean;
};
type Observation = Pin & {
    observedMs: number;
};
type Evidence = Observation & {
    landed: readonly string[];
    live: readonly string[];
};
type Delivery = 'unknown' | 'landed' | 'live';
type Gap = {
    ticket: string;
    on?: string;
    reason: 'missing prerequisite' | 'unknown prerequisites' | 'restricted prerequisite';
};
type Conflict = {
    ticket: string;
    on: string;
    reason: 'prerequisite ranked later' | 'prerequisite later in tie';
};
/** One authorized observation. Lower ranks come first. A tracker closure alone proves no landing. */
export type RankedOrder = Observation & {
    rows: readonly Ticket[];
    evidence?: Evidence;
};
/** Independently supplied current access and freshness limits in milliseconds. */
export type OrderReader = Pin & {
    readable: readonly string[];
    asOfMs: number;
    maxAgeMs: number;
};
/** Compare the creator's ranking with hard prerequisites. No work is scheduled. */
export declare function compareOrder(snapshot: RankedOrder, reader: OrderReader | null): {
    readonly kind: "denied";
} | {
    readonly kind: "invalid";
} | {
    readonly cycle: string[];
    readonly gaps: Gap[];
    readonly holds: readonly (Gap | {
        readonly ticket: string;
        readonly on: string;
        readonly reason: "stale evidence" | "closed without landing evidence" | "unverified";
    })[];
    readonly waves: null;
    readonly revision: string;
    readonly observedMs: number;
    readonly evidenceObservedMs: number | null;
    readonly stale: boolean;
    readonly counts: {
        input: number;
        output: number;
    };
    readonly rows: {
        id: string;
        rank: number;
        closed: boolean | null;
        delivery: Delivery;
    }[];
    readonly conflicts: Conflict[];
    readonly kind: "cycle";
} | {
    readonly holds: readonly (Gap | {
        readonly ticket: string;
        readonly on: string;
        readonly reason: "stale evidence" | "closed without landing evidence" | "unverified";
    })[];
    readonly waves: string[][] | null;
    readonly revision: string;
    readonly observedMs: number;
    readonly evidenceObservedMs: number | null;
    readonly stale: boolean;
    readonly counts: {
        input: number;
        output: number;
    };
    readonly rows: {
        id: string;
        rank: number;
        closed: boolean | null;
        delivery: Delivery;
    }[];
    readonly conflicts: Conflict[];
    readonly kind: "compared";
};
export {};
