type Identity = {
    id: string;
    generation: string;
};
type Progress = {
    completed: number;
    total: number;
};
type Ticket = Identity & {
    held: boolean;
};
/** One display rank. Only a named group carries a complete list of authorized ticket identities. */
export type PriorityRow = Ticket & {
    kind?: string;
    progress?: Progress;
    group?: {
        name: string;
        members: readonly Ticket[];
    };
};
/** Current authorized tickets plus the independently pinned admission bindings for a grouped project. */
export type PriorityScope = {
    queue: string;
    project: string;
    revision: string;
    members: readonly (Identity & {
        work: string | null;
        ref?: string;
        kind?: string;
        progress?: Progress;
        completed?: boolean;
    })[];
    groups?: {
        revision: string;
        bindings: readonly {
            project: string;
            work: string;
            ref: string;
            generation: string;
        }[];
    };
};
type QueueRead = {
    queue: string;
    project: string;
    revision: string;
    membership: string | null;
    order: readonly string[];
    groups: readonly {
        id: string;
        name: string;
        members: readonly string[];
        held: readonly string[];
    }[];
};
/**
 * Join Queue's readQueueGroups result to current project tickets before display filters.
 * Supply only that project's holds from the same queue revision. A reopened or missing member
 * invalidates Priority. Other ticket views keep their own authorization checks.
 */
export declare function projectPriority(pin: PriorityScope, page: QueueRead, holds: readonly string[]): PriorityRow[] | null;
export {};
