import { projectActivity } from './selection.js';
/** The part that the graph needs of one feature, as `projectScope` of Build Order returns it for the current reader. */
export type BuildOrder = {
    revision: string;
    feature: string;
    complete: boolean;
    tickets: readonly {
        id: string;
        title: string;
        url: string;
        wave?: number;
        external: boolean;
    }[];
    links: readonly {
        kind: string;
        from: string;
        to: string;
    }[];
    /** restricted says that something hidden holds the ticket. It never says what. */
    holds: readonly ({
        ticket: string;
        on: string;
        kind: string;
    } | {
        ticket: string;
        restricted: true;
    })[];
};
type Input = Parameters<typeof projectActivity>[0];
type Snapshot = Input['snapshots'][number];
type Stamp = Input['access'][number] & {
    executor: string;
    epoch: string;
    generation: number;
};
type Page<T> = Stamp & {
    observedMs: number;
    coverage: Snapshot['coverage'];
    data: T;
};
type Member = {
    id: string;
    generation: string;
};
type Pin = Member & {
    ref: string;
    revision: string;
    work: string | null;
};
type Authority = Stamp & {
    queue: string;
    queueRevision: string;
    feature: string;
    orderRevision: string;
    members: readonly Pin[];
};
type TrackerRead = {
    kind: 'ok';
    ref: string;
    generation?: string;
    revision: string;
    lifecycle: 'Open' | 'Active' | 'Done';
    coverage: {
        history: string;
        labels: string;
        incarnation: string;
    };
    values: Readonly<Record<string, unknown>>;
    reason?: string;
    history?: readonly unknown[];
};
type Queue = {
    head: {
        queue: string;
        revision: string;
        order: readonly string[];
        holds: readonly string[];
    };
    bindings: readonly {
        work: string;
        ref: string;
        generation: string;
    }[];
};
type Attempt = NonNullable<Snapshot['attempts']>[number] & {
    executor: string;
};
type Work = Pick<Snapshot, 'tickets' | 'jobs' | 'unavailable'> & {
    attempts: readonly Attempt[];
};
type Impact = NonNullable<NonNullable<Snapshot['graph']>[number]['impact']>;
type Plan = {
    view: BuildOrder;
    bindings: readonly (Member & {
        impact?: Impact;
    })[];
};
type Control = Pick<Stamp, 'repository' | 'grant' | 'executor' | 'epoch'> & Pick<Input, 'state' | 'action'>;
/**
 * One authorized feature before display filters. Pin current independently of the arriving pages.
 * A grant is scoped to viewer, project and provider instance. Rotate epoch on remount or executor change.
 * Bind queue keys and plan subjects at admission. Never attach a reopened generation at read time.
 * Coverage describes the authorized read. A complete read can include unnamed restricted holds.
 */
export type PlanningRead = {
    current: Authority | null;
    asOfMs: number;
    maxAgeMs: number;
    control?: Control;
    activity: Page<Work>;
    tracker: Page<readonly TrackerRead[]>;
    queue: Page<Queue>;
    order: Page<Plan>;
};
/**
 * Supply the activity views with one authorized feature, before display filters.
 * Pass even an empty result to update on every change of access. No tracker payloads or queue keys.
 */
export declare function planningInput(read: PlanningRead): Pick<Input, 'access' | 'snapshots' | 'asOfMs' | 'maxAgeMs'>;
/**
 * Project already authorized ticket reads for one board. No I/O, edits, claims or dispatch authority.
 * @param read - Current pin, owner pages and optional same-view controls. Times are milliseconds.
 * @returns Section rows with rank before filtering. On unavailable the caller must clear the entire view.
 */
export declare function projectPlanning(read: PlanningRead): {
    readonly kind: "unavailable";
} | {
    readonly kind: "ready";
    readonly epoch: string;
    readonly generation: number;
    readonly ageMs: number;
    readonly state: {
        view: "timeline" | "graph" | "list" | "kanban";
        scope: {
            epic?: string;
            feature?: string;
            lane?: string;
            lifecycle?: "Open" | "Active" | "Done";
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
    readonly orderRevision: string;
    readonly orderComplete: boolean;
    readonly queueRevision: string;
    readonly sections: {
        plan: {
            id: string;
            sec: "plan" | "nq" | "now" | "hist";
            pickup: boolean;
            qpos: number | null;
            cue: {
                held: string | null;
                waitAny: boolean;
            } | null;
            ord: number;
            deps: string[];
            wave: number | undefined;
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
            identity: {
                id: string;
                generation: string;
            } & {
                repository: string;
                grant: string;
                kind: "ticket" | "job";
            };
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
        nq: {
            id: string;
            sec: "plan" | "nq" | "now" | "hist";
            pickup: boolean;
            qpos: number | null;
            cue: {
                held: string | null;
                waitAny: boolean;
            } | null;
            ord: number;
            deps: string[];
            wave: number | undefined;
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
            identity: {
                id: string;
                generation: string;
            } & {
                repository: string;
                grant: string;
                kind: "ticket" | "job";
            };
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
        now: {
            id: string;
            sec: "plan" | "nq" | "now" | "hist";
            pickup: boolean;
            qpos: number | null;
            cue: {
                held: string | null;
                waitAny: boolean;
            } | null;
            ord: number;
            deps: string[];
            wave: number | undefined;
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
            identity: {
                id: string;
                generation: string;
            } & {
                repository: string;
                grant: string;
                kind: "ticket" | "job";
            };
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
        hist: {
            id: string;
            sec: "plan" | "nq" | "now" | "hist";
            pickup: boolean;
            qpos: number | null;
            cue: {
                held: string | null;
                waitAny: boolean;
            } | null;
            ord: number;
            deps: string[];
            wave: number | undefined;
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
            identity: {
                id: string;
                generation: string;
            } & {
                repository: string;
                grant: string;
                kind: "ticket" | "job";
            };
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
    };
};
export {};
