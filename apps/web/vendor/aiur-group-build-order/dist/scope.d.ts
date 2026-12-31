import type { analyzeOrder, Order } from './analyzeOrder.js';
/** Titles and links paired with waves and holds computed over the complete plan. */
export type AnnotatedOrder = {
    major: number;
    order: Omit<Order, 'tickets'> & {
        tickets: readonly {
            id: string;
            title: string;
            url: string;
        }[];
    };
    analysis: Extract<ReturnType<typeof analyzeOrder>, {
        ok: true;
    }>;
};
/** A feature selection and the exact tickets and gates the current reader may see. */
export type ReadScope = {
    revision: string;
    feature: string;
    selected?: string;
    readable: {
        tickets: readonly string[];
        gates: readonly string[];
    };
};
/**
 * Project one feature on the server using the reader’s current scope and full-plan wave numbers.
 * Collapse hidden holds per ticket. A restricted or stale feature returns `staleScope`.
 */
export declare function projectScope({ major, order, analysis }: AnnotatedOrder, scope: ReadScope): "unsupportedMajor" | "staleScope" | {
    revision: string;
    feature: string;
    selected: string | null;
    breadcrumbs: {
        id: string;
        title: string;
        url: string;
    }[];
    tickets: {
        id: string;
        title: string;
        url: string;
        wave: number | undefined;
        external: boolean;
    }[];
    holds: ({
        ticket: string;
        on: string;
        kind: "check" | "gate";
    } | {
        ticket: string;
        restricted: true;
    })[];
    links: {
        kind: "contains" | "depends_on" | "gates" | "serializes_with" | "suggested_after";
        from: string;
        to: string;
    }[];
    complete: boolean;
};
