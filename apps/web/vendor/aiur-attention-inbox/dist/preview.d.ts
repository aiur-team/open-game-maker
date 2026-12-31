import type { CaseLink } from './inbox.js';
/** A source-scoped reference. Bind each source to one account and channel in the selected project. */
export type UnreadLink = Omit<CaseLink, 'source'> & {
    source: string;
};
type Item = UnreadLink & {
    origin?: UnreadLink | null;
    proven?: boolean;
};
type Page = {
    complete: boolean;
    items: readonly Item[];
};
/** An authenticated metadata adapter. A proven origin must be the verified first message in the chain. */
export interface UnreadSource {
    /** Check current membership, and when given a link, access to that exact item. */
    allowed(project: string, link?: UnreadLink): boolean;
    requiresAck: boolean;
    /** Return unread references only. Never advance cursors, acknowledge, wake or repair missing metadata. */
    preview?(project: string): Page | 'forbidden' | 'unavailable';
}
type Query = {
    projects: readonly string[];
    sources: Readonly<Record<string, UnreadSource>>;
};
/**
 * Preview unread links using fresh grants on every call. No counts or cursors are cached.
 * @param input - Select projects and their trusted metadata readers, keyed by source.
 * @returns One row per visible attested origin or independent copy. Missing safe previews and partial
 * pages leave gaps. A forbidden source contributes neither a link, an unread count nor a gap.
 */
export declare function previewUnread({ projects, sources }: Query): {
    count: number;
    rows: {
        link: UnreadLink;
    }[];
    gaps: {
        project: string;
        source: string;
    }[];
};
export {};
