import type { ActivityBoard, ActivityInput } from './views.js';
import type { BuildOrder as ScopedOrder } from './planning.js';
/** The same authorized feature read used for the board and its optional graph. */
export type BuildOrder = ScopedOrder;
/** One order with the repository, grant and revision of the board data that it belongs to. null when nobody has it. */
export type OrderSource = ActivityInput['access'][number] & {
    order: BuildOrder | null;
};
/** What the renderer shows. onBoard lists the tickets that can be selected in the current filter. keepZoom saves a zoom for this order only. */
export type GraphState = {
    order: BuildOrder;
    selected: string | null;
    zoom: number;
    onBoard: ReadonlySet<string>;
    keepZoom(value: number): void;
};
/** What the renderer reports. select and open return false when the ticket is not on the board. After dispose they do nothing. */
export type GraphEvents = {
    select(id: string): boolean;
    open(id: string, origin: HTMLElement): boolean;
};
/** Any graph library, wrapped by the host. */
export type GraphRenderer = (host: HTMLElement, events: GraphEvents) => {
    update(state: GraphState): void;
    dispose(): void;
};
/**
 * Add the Build Order view to a mounted board. load runs at the first visit of the graph, so a visit of the list loads nothing.
 * Nothing here reads a tracker or asks for a missing order. Holds are also written as text, which stays when the renderer fails.
 * Zoom is kept while the order has the same revision. The renderer stays mounted for a new revision under the same grant.
 */
export declare function attachBuildOrder(board: Pick<ActivityBoard, 'attachGraph'>, { source, load }: {
    source: OrderSource | null;
    load(): Promise<GraphRenderer>;
}): {
    /** Replace the order, for example after new board data. An order of other data is not shown. */
    update(next: OrderSource | null): void;
    /** Remove the graph. The board shows the list with the same selection. */
    detach: () => void;
};
