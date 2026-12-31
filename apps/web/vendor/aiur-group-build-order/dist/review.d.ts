/** Visible members of one authorized projectScope, annotated only with matching board data. */
export type OrderReview = {
    repository: string;
    revision: string;
    feature: string;
    complete: boolean;
    /** Optional issue outcomes for this revision. Count only visible members. Never infer delivery from closure. */
    issues?: {
        title: string;
        repository: string;
        revision: string;
        rows: readonly {
            id: string;
            generation: string;
            done: boolean;
        }[];
    };
    tickets: readonly {
        id: string;
        generation: string;
        title: string;
        lane?: string;
        wave?: number;
        state: 'held' | 'blocked' | 'paused' | 'active' | 'queued' | 'unranked' | 'open' | 'closed' | 'not_planned';
        progress?: number;
    }[];
    links: readonly {
        from: string;
        to: string;
        kind: 'depends_on' | 'serializes_with';
    }[];
};
type Ticket = OrderReview['tickets'][number];
type Open = (ticket: Ticket, origin: HTMLElement) => void;
/** Render a held order without fetching its catalog, resolving URLs or calculating permission to start work. */
export declare function reviewOrder(root: HTMLElement, order: OrderReview, open?: Open): void;
export {};
