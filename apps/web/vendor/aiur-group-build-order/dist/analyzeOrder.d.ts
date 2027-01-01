import type { readOrder } from './readOrder.js';
type Saved = Extract<ReturnType<typeof readOrder>, {
    ok: true;
}>['value'];
/** The tickets, gates and dependency edges for one saved revision. */
export type Order = Pick<Saved, 'revision' | 'edges'> & {
    tickets: readonly {
        id: string;
    }[];
    gates: readonly {
        key: string;
    }[];
};
/** Checks and gates confirmed at this revision. Unlisted prerequisites remain outstanding. */
export type Verified = {
    revision: string;
    checks: readonly string[];
    gates: readonly string[];
};
/** A check or gate that prevents a ticket from starting. */
export type Hold = {
    ticket: string;
    on: string;
    kind: 'check' | 'gate';
};
/**
 * Compute dependency waves, a critical path, serialization conflicts and unmet checks or gates.
 * Verified results must match the plan revision. A wave position never grants permission to start.
 */
export declare function analyzeOrder({ revision, tickets, gates, edges }: Order, verified?: Verified): {
    readonly ok: false;
    readonly path: string;
    readonly message: string;
} | {
    cycle: string[];
    ok: false;
    path: string;
    message: string;
    readonly revision?: undefined;
    readonly waves?: undefined;
    readonly criticalPath?: undefined;
    readonly conflicts?: undefined;
    readonly holds?: undefined;
} | {
    readonly ok: true;
    readonly revision: string;
    readonly waves: string[][];
    readonly criticalPath: string[];
    readonly conflicts: [string, string][];
    readonly holds: Hold[];
};
export {};
