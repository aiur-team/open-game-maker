import { type DetailReader, type DetailState, type History } from './controller.js';
import type { Detail, TicketKey } from './detail.js';
/** The attempt that a message or an approval is meant for. */
export type DetailTarget = {
    attempt: string;
    worker: string;
};
/** What one host part may work with. It is a copy, and it never changes when the ticket gets another worker. */
export type SlotContext = {
    key: TicketKey;
    revision: number;
    target: DetailTarget | null;
    detail: Detail;
    /** Ask this again right before an effect. It is false after a transfer, a lost access, a newer revision that is not shown yet, or a closed dialog. */
    current(): boolean;
    /** Ends when this part is removed for any reason. */
    signal: AbortSignal;
};
/** A single ready revision. The host grants its own actions only while live and current. */
export type DetailPanel = SlotContext & {
    live: boolean;
    history: DetailState['history'];
    /** Return the merged source, including any gap, or null after this panel retires. */
    loadEarlier(source: string): Promise<History | null>;
};
type Slot = (context: SlotContext) => HTMLElement | null | undefined;
/**
 * Host parts. Give only what this viewer may see or do. Without a part there is nothing in its place.
 * cover, document and conversation are for reading and live as long as one opening. composer lives for one attempt, and actions for one revision.
 */
export type DetailSlots = {
    cover?: Slot;
    document?: Slot;
    conversation?: Slot;
    composer?: Slot;
    actions?: Slot;
};
/** A picture or recording that the host already holds, as a blob: or data: address. src is null when it does not have it. The dialog loads no other address. */
export type DetailMedia = {
    kind: 'image' | 'video' | 'audio';
    label: string;
    src: string | null;
};
/** The words and links of one ticket. key must name the same opening, or nothing of it is shown. */
export type DetailCard = {
    key: TicketKey;
    title: string;
    links?: readonly {
        label: string;
        href: string;
    }[];
    media?: readonly DetailMedia[];
};
/** What the host gives to one dialog. */
export type DetailOptions = {
    /** Reads held evidence after the host checked access to the details. Access to the board is not enough. */
    reader: DetailReader;
    /**
     * Replace the default body and slots with one host layout under [part=panel]. The dialog keeps its
     * heading, safe links, refresh, dismissal and focus. Paging preserves the panel. A changed revision,
     * stream loss, stale read or close aborts it. Keep drafts with the host and recheck grants before effects.
     */
    panel?(context: DetailPanel): HTMLElement;
    /** Asked again for each state with evidence, and never without access. */
    card?(key: TicketKey): DetailCard | null | undefined;
    /** The parts that this viewer may have now. Asked again for each change, each redraw and each action. A part that is missing from the answer is removed at once. */
    slots?(key: TicketKey): DetailSlots | null | undefined;
    /** The row of this ticket after the board was drawn again, or the board when the ticket has no row now. Asked only when the first row is gone. */
    origin?(key: TicketKey): HTMLElement | null | undefined;
    onState?(state: DetailState): void;
    /** The dialog is closed, its content is gone and the focus is back. */
    onClose?(key: TicketKey): void;
    /** Milliseconds since the Unix epoch. */
    now?(): number;
};
/**
 * Add one ticket dialog to a host element. Nothing is read before open.
 * The dialog sends nothing by itself. Every message, approval or change belongs to a host part, and the host checks the right to do it again.
 */
export declare function mountTicketDetail(root: HTMLElement, options: DetailOptions): {
    /** The dialog element, for the skin of the host. */
    dialog: HTMLDialogElement;
    /** What is known now. closed when no ticket is selected. */
    readonly state: DetailState;
    /** Show one ticket. Closing returns the focus to returnFocus. False for a key without a full identity, a removed host or a disposed dialog. */
    open(key: TicketKey, returnFocus: HTMLElement): boolean;
    /** Load what came before in one source. True only when it was added. */
    loadEarlier: (source: string) => Promise<boolean>;
    refresh: () => boolean;
    close: () => void;
    /** Close and remove the dialog. Late answers and calls do nothing. */
    dispose(): void;
};
/** The handle of one mounted dialog. */
export type TicketDetailDialog = ReturnType<typeof mountTicketDetail>;
export {};
