type Frame = {
    repository: string;
    grant: string;
    revision: string;
};
type Member = {
    id: string;
    generation: string;
};
type Identity = Member & {
    repository: string;
    grant: string;
    kind: 'ticket' | 'job';
};
type Work = Member & {
    title: string;
    epic?: string;
    feature?: string;
    lane?: string;
    repository?: string;
    identity?: Identity;
};
type Cause = {
    reason: string;
    step?: string;
};
type Ticket = Work & {
    lifecycle: 'Open' | 'Active' | 'Done';
    closure?: {
        end: number;
        status: 'closed' | 'not_planned';
    };
    planning?: {
        position: number | null;
        pickup: boolean;
    };
    queueHeld?: boolean;
    pauses: readonly Cause[];
    blockers: readonly Cause[];
};
type Dependency = Frame & Member & {
    dependency: 'clear' | 'unmet' | 'outside' | 'incomplete';
    impact?: {
        revision: string;
        authorized: boolean;
        count: number;
    };
};
type Attempt = Frame & Identity & {
    stalled: boolean;
    provider: string | null;
};
type Snapshot = Frame & {
    observedMs: number | null;
    coverage: 'complete' | 'partial';
    tickets: readonly Ticket[];
    jobs?: readonly Work[];
    graph?: readonly Dependency[];
    attempts?: readonly Attempt[];
    unavailable?: readonly ('tickets' | 'jobs' | 'graph' | 'attempts')[];
};
type Scope = {
    epic?: string;
    feature?: string;
    lane?: string;
    lifecycle?: Ticket['lifecycle'];
    paused?: boolean;
    blocked?: boolean;
    queueHeld?: boolean;
    held?: boolean;
    stalled?: boolean;
};
type View = 'list' | 'timeline' | 'kanban' | 'graph';
type State = {
    view: View;
    scope: Scope;
    selected: Identity | null;
};
type Action = {
    type: 'select';
    identity: Identity | null;
} | {
    type: 'filter';
    scope: Scope;
} | {
    type: 'view';
    view: View;
} | {
    type: 'restore';
    saved: unknown;
};
type Input = {
    access: readonly Frame[];
    snapshots: readonly Snapshot[];
    asOfMs: number;
    maxAgeMs: number;
    state?: Partial<State>;
    action?: Action;
};
/**
 * Project authorized work and round-trip the Dashboard's selection without tracker reads.
 * @param input - The host supplies each current grant generation and revision separately from
 * its authorized owner snapshots. Use nonsecret grant IDs, safe causes and one dependency
 * summary per ticket. Supply empty arrays for known empty sections. Source sample time, observation cutoff and age limit use milliseconds.
 * Optional tracker closure times are milliseconds. A closed ticket makes no claim about a merge.
 * @returns Visible rows, source freshness and serializable state. A null blocked flag means
 * unknown dependency evidence. Restore a link via the restore action to keep the current view
 * on failure. Only fresh, complete sources set complete. Rows never authorize work.
 */
export declare function projectActivity(input: Input): {
    rows: {
        selected: boolean;
        impact?: number | undefined;
        queueHeld?: true | undefined;
        end?: number | undefined;
        status?: "closed" | "not_planned" | undefined;
        planning?: {
            position: number | null;
            pickup: boolean;
            section: "plan" | "nq";
        } | undefined;
        identity: Identity;
        title: string;
        epic: string | undefined;
        feature: string | undefined;
        lane: string | undefined;
        lifecycle: "Open" | "Active" | "Done" | null;
        paused: boolean;
        pauses: ({
            reason: string;
            step?: undefined;
        } | {
            reason: string;
            step: string;
        })[];
        blocked: boolean | null;
        blockers: ({
            reason: string;
            step?: undefined;
        } | {
            reason: string;
            step: string;
        })[];
        dependency: "clear" | "unmet" | "outside" | "incomplete" | null;
        stalled: boolean | null;
        provider: string | null;
    }[];
    sources: {
        repository: string;
        revision: string;
        ageMs: number | null;
        freshness: "unknown" | "stale" | "fresh";
        reasons: string[];
    }[];
    state: {
        view: View;
        scope: {
            epic?: string;
            feature?: string;
            lane?: string;
            lifecycle?: Ticket["lifecycle"];
            paused?: boolean;
            blocked?: boolean;
            queueHeld?: boolean;
            held?: boolean;
            stalled?: boolean;
        };
        selected: {
            id: string;
            generation: string;
            repository: string;
            grant: string;
            kind: "ticket" | "job";
        } | null;
    };
    complete: boolean;
};
export {};
