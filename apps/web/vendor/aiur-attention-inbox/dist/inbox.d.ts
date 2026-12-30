type Source = 'requests' | 'incidents' | 'revisions';
type Query = {
    projects: readonly string[];
    sources: readonly Source[];
    nowMs: number;
    limit: number;
};
/** A scoped reference for opening an exact revision through its owner, which checks access again. */
export type CaseLink = {
    project: string;
    source: Source;
    object: string;
    revision: number;
};
/**
 * One non-consuming owner read. Include only cases visible to the current caller.
 * Mark partial, stale or interrupted listings incomplete. A forwarded case needs the reader's
 * attestation of its original link and current access (proven). Creation times are epoch milliseconds.
 */
export type CasePage = {
    complete: boolean;
    items: readonly (CaseLink & {
        open: boolean;
        createdMs: number | null;
        proven?: boolean;
    })[];
};
type Readers = Partial<Record<Source, (project: string) => CasePage | 'forbidden' | 'unavailable'>>;
type Row = {
    link: CaseLink;
    ageMs: number | null;
};
type Gap = {
    kind: 'source';
    project: string;
    source: Source;
} | {
    kind: 'conflict';
    link: CaseLink;
} | {
    kind: 'more';
};
/**
 * List unresolved references oldest first, breaking ties by scoped origin. Viewing takes no case.
 * @param query - Requested projects and sources, current epoch milliseconds and a positive row limit.
 * @param readers - Trusted adapters check the caller on each read, including forwarded origins.
 * Revision work requires its own current assignment read and cannot be forwarded.
 * Each requested project and source pair is read once. A forbidden pair contributes no data or gap.
 * @returns Denied for invalid, empty or entirely forbidden scope. Missing pages, disputed revisions
 * and a page cut leave gaps. An open revision stays visible when contradicted or older than another
 * observation. Absence never confirms resolution. Unknown or future creation times give null age.
 */
export declare function inbox(query: Query, readers: Readers): {
    rows: Row[];
    gaps: Gap[];
} | 'denied';
export {};
