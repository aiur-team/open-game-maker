/** One opening of one ticket. A reopened ticket has another generation, and another project can use the same number. */
export type TicketKey = {
    project: string;
    repository: string;
    ticket: string;
    generation: string;
};
/** An answer of one evidence owner for this viewer, or why there is none. The host has already checked access. */
export type Reading<T> = {
    status: 'read';
    key: TicketKey;
    observedMs: number | null;
    value: T;
} | {
    status: 'denied' | 'missing' | 'stale' | 'unavailable';
};
type HoldKind = {
    kind: 'paused' | 'blocked' | 'waiting';
    untilMs?: number;
};
/**
 * Something that stops work. Each one is released on its own. untilMs is only for a timed wait. For a restricted hold
 * this viewer may know that it exists, but not what it is, so its owner should leave out the rest.
 */
export type Hold = HoldKind & ({
    restricted?: false;
    id: string;
    reason: string;
    release: string;
} | {
    restricted: true;
    id?: string;
    reason?: string;
    release?: string;
});
/** A step and the results it needs. producer is the only one whose result counts. met is null while nobody knows. */
export type Step = {
    id: string;
    needs: readonly {
        producer: string;
        milestone: string;
        met: boolean | null;
    }[];
};
/** A message to one worker attempt. Only a matching turn receipt establishes consumption. */
export type Reply = {
    id: string;
    attempt: string;
    worker: string;
    queued: boolean;
    /** Include only for an observed endpoint receipt. Copy the enclosing reading time, not the event time. */
    endpoint?: {
        message: string;
        attempt: string;
        worker: string;
        observedMs: number;
    } | null;
    receipt?: {
        message: string;
        attempt: string;
        turn: string;
    } | null;
};
/** The separate evidence owners of one ticket. Leave out a source that was never asked. */
export type Sources = {
    lifecycle?: Reading<{
        state: 'Open' | 'Active' | 'Done';
        revision: string;
        delivered?: boolean | null;
    }>;
    admission?: Reading<{
        admitted: boolean;
        reason: string;
    }>;
    holds?: Reading<readonly Hold[]>;
    steps?: Reading<readonly Step[]>;
    attempt?: Reading<{
        id: string;
        worker: string;
        outcome: 'running' | 'failed' | 'stopped' | 'finished' | 'unknown';
    }>;
    claim?: Reading<{
        holder: string;
        acquiredMs: number | null;
        expiresMs: number | null;
    }>;
    pull?: Reading<{
        number: number;
        head: string;
    }>;
    checks?: Reading<readonly {
        name: string;
        head: string;
        result: 'passed' | 'failed' | 'pending';
    }[]>;
    review?: Reading<{
        head: string;
        state: 'outstanding' | 'approved' | 'changesRequested';
    }>;
    history?: Reading<{
        attempts: readonly string[];
        gap: boolean;
    }>;
    replies?: Reading<readonly Reply[]>;
    progress?: Reading<{
        attempt: string;
        turn: string;
        text: string;
    }>;
};
/** What one source says. historical belongs to another opening of this ticket and describes nothing current. */
export type Section<T> = {
    status: 'current' | 'historical';
    generation: string;
    observedMs: number | null;
    checkedAgoMs: number | null;
    value: T;
} | {
    status: 'denied' | 'missing' | 'stale' | 'unavailable' | 'unknown';
};
/**
 * Show the evidence of one selected ticket side by side. No source changes what another one says.
 * The result has no actions. Ask the host for a grant, also when a claim names this viewer.
 * @param selected - The ticket and opening that the drawer shows.
 * @param atMs - The viewer's time in milliseconds since the Unix epoch.
 * @returns `invalid` when the selection has no full identity or time.
 */
export declare function projectDetail(selected: TicketKey, atMs: number, sources: Sources): "invalid" | {
    key: TicketKey;
    atMs: number;
    lifecycle: Section<{
        delivery?: "unknown" | "confirmed" | undefined;
        state: "Open" | "Active" | "Done";
        revision: string;
    }>;
    admission: Section<{
        admitted: boolean;
        reason: string;
    }>;
    holds: Section<({
        kind: "waiting" | "paused" | "blocked";
        active: boolean;
        restricted: true;
    } | {
        untilMs?: number | undefined;
        id: string;
        kind: "waiting" | "paused" | "blocked";
        active: boolean;
        reason: string;
        release: string;
        restricted?: undefined;
    })[]>;
    steps: Section<{
        id: string;
        ready: boolean;
        waitsFor: {
            producer: string;
            milestone: string;
            met: boolean | null;
        }[];
    }[]>;
    attempt: Section<{
        id: string;
        worker: string;
        outcome: "failed" | "stopped" | "unknown" | "finished" | "running";
    }>;
    claim: Section<{
        state: "unknown" | "expired" | "historical" | "valid";
        owner: string | null;
        lastHolder: string;
        ageMs: number | null;
        expiresMs: number | null;
    }>;
    pull: Section<{
        number: number;
        head: string;
    }>;
    checks: Section<{
        name: string;
        result: "failed" | "pending" | "passed";
        head: string;
        appliesTo: "unknown" | "currentHead" | "otherHead";
    }[]>;
    review: Section<{
        state: "outstanding" | "approved" | "changesRequested";
        head: string;
        appliesTo: "unknown" | "currentHead" | "otherHead";
    }>;
    history: Section<{
        attempts: string[];
        gap: boolean;
    }>;
    replies: Section<({
        id: string;
        attempt: string;
        worker: string;
        delivery: "consumed";
    } | {
        id: string;
        attempt: string;
        worker: string;
        delivery: "delivered";
    } | {
        id: string;
        attempt: string;
        worker: string;
        delivery: "unknown" | "queued";
    })[]>;
    progress: Section<{
        attempt: string;
        turn: string;
        text: string;
    }>;
};
/** Independent sections for the ticket drawer. Every section can be missing while the others are known. */
export type Detail = Exclude<ReturnType<typeof projectDetail>, 'invalid'>;
export {};
