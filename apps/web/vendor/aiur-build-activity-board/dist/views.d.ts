import { projectActivity } from './selection.js';
type Input = Parameters<typeof projectActivity>[0];
type Projection = ReturnType<typeof projectActivity>;
type State = Projection['state'];
/** One visible ticket or job, as the merged selection projects it. */
export type ActivityRow = Projection['rows'][number];
/** Repository, grant, kind, ID and generation. Two equal numbers can be different work. */
export type ActivityIdentity = ActivityRow['identity'];
/** The authorized local data. The host replaces it as a whole, also when access changes. */
export type ActivityInput = Pick<Input, 'access' | 'snapshots' | 'asOfMs' | 'maxAgeMs'>;
/** What an optional graph gets. select and open do nothing after the reader left this graph or it was removed. */
export type GraphContext = {
    host: HTMLElement;
    access: ActivityInput['access'];
    rows: readonly ActivityRow[];
    selected: ActivityIdentity | null;
    select(identity: ActivityIdentity): void;
    open(identity: ActivityIdentity, origin: HTMLElement): void;
};
/**
 * An optional view that the host adds. render is called again for each change and may keep its own nodes in host.
 * hide is called when the reader leaves the graph and when the graph or the board is removed, so it can be called twice.
 */
export type GraphView = {
    render(context: GraphContext): void;
    hide(): void;
};
/** Local data and optional host parts for one mounted board. */
export type ActivityOptions = ActivityInput & {
    state?: Partial<State>;
    /** When the work ran. The timeline lists work without a start under its own heading. */
    times?(identity: ActivityIdentity): {
        startMs: number;
        endMs: number | null;
    } | undefined;
    /** A picture or other extra for one card, asked once for each update. Without it, or if it fails, the card is plain text. */
    media?(row: ActivityRow): HTMLElement | undefined;
    onOpen?(identity: ActivityIdentity, view: State['view'], origin: HTMLElement): void;
    onState?(state: State): void;
};
/**
 * Show one local projection as list, board or timeline in a host element. Changing the view reads nothing.
 * Selection and keyboard focus follow the same ticket through a new view, order or snapshot.
 * @returns A handle for the host, or `invalid_snapshot` before anything was mounted.
 */
export declare function mountActivityViews(root: HTMLElement, options: ActivityOptions): "invalid_snapshot" | {
    /** Replace the authorized data. Returns false and shows no rows if it cannot be read. */
    update(next: ActivityInput): boolean;
    /** Keep only matching work. The selection stays if it still matches. */
    setScope: (scope: State["scope"]) => boolean;
    /** Change the view. Returns false for a graph that is not attached. */
    setView: (view: State["view"]) => boolean;
    /** The current view, filters and selection for a link or a later visit. */
    capture: () => {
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
    } | null;
    /** Return to a captured state under the current access. A selection that is gone changes nothing and returns false. */
    restore(saved: unknown): boolean;
    /** Add an optional graph. The returned function removes it and goes back to the list with the same selection. */
    attachGraph(view: GraphView): () => void;
    /** Remove the board, its listeners and its graph. Late calls do nothing. */
    dispose(): void;
};
/** The handle of a mounted board. */
export type ActivityBoard = Exclude<ReturnType<typeof mountActivityViews>, string>;
export {};
