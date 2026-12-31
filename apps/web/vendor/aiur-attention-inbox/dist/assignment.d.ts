import type { CaseLink, CasePage } from './inbox.js';
type Receipt = {
    handler: string;
    receipt: string;
};
type Claim = {
    link: CaseLink;
    key: string;
    reassign?: Receipt;
};
type Access = {
    actor: string;
    current: CaseLink & {
        open: boolean;
        author?: string;
    };
    allowed: (id: string) => boolean;
    canReassign?: boolean;
};
/** One durable row per case revision. The handler and its retry evidence change together. */
export type Assignment = Receipt & {
    link: CaseLink;
    actor: string;
    key: string;
    replaces: string | null;
};
/** Serialize assignments with the owner's current revision, open state and routing grants. */
export interface CaseStore {
    /** Check caller and target inside the lock. Supply the current Request reference and author for revisions.
     * Commit the full row before returning. */
    transact<T>(link: CaseLink, decide: (routes: Map<string, Assignment>, access: Access) => T): T | 'denied' | 'unavailable';
    /** Optional post-commit hint. Recheck live eligibility and the current receipt before delivery. */
    notify?(notice: Receipt & {
        link: CaseLink;
    }): void;
}
/**
 * Claim the current open revision as the authenticated actor. Only an operator may replace a receipt.
 * @param input - The exact inbox link and retry key. Reassignment names the next handler and prior receipt.
 * @param store - Supplies current grants on every attempt, including a retry after a lost reply.
 * @returns A routing receipt only. Retry uncertainty with the same input. No answer or delivery is implied.
 */
export declare function takeCase(input: Claim, store: CaseStore): Receipt | 'denied' | 'stale' | 'taken' | 'unavailable' | 'uncertain';
type Revisions = {
    project: string;
    items: readonly {
        reference: string;
        revision: number;
        author: string;
    }[];
    coverage: {
        complete: boolean;
    };
    next?: string;
    after?: string;
};
/**
 * Show the author or reassigned handler their current revision work, without claiming or notifying.
 * @param owner - A fresh request.revisions page from this project. Never infer completion from a page cut or stale assignment.
 * @param store - Recheck each reference, author, reader grant and assignment in one transaction.
 */
export declare function revisionCases(project: string, owner: Revisions | 'forbidden' | 'unavailable' | 'invalid', store: CaseStore): CasePage | 'forbidden' | 'unavailable';
export {};
