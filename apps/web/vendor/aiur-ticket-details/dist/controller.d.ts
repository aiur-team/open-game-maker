import { type Detail, type Sources, type TicketKey } from './detail.js';
type Failure = {
    status: 'denied' | 'missing' | 'stale' | 'unavailable';
};
/** One message or event of the ticket's past. attempt is null when it belongs to no attempt. */
export type Entry = {
    id: string;
    attempt: string | null;
    atMs: number | null;
    text: string;
};
/** The newest entries of one history source, oldest first. cursor asks for what came before them. gap says that something is missing. */
export type History = {
    entries: readonly Entry[];
    cursor: string | null;
    gap: boolean;
};
/** The owner's non-secret history grant generation opts in to current-revision pages and scoped refresh hints. */
type Access = {
    historyGrant?: string;
};
/** The held evidence of one opening of one ticket. Its owner raises revision with every change. */
export type Snapshot = Access & {
    status: 'read';
    key: TicketKey;
    revision: number;
    sources: Sources;
    history: Readonly<Record<string, History>>;
};
/** Entries before one cursor. Repeat the requested cursor and, for scoped history, the snapshot's revision and historyGrant. */
export type Page = Access & History & {
    status: 'read';
    key: TicketKey;
    source: string;
    asked: string;
    revision: number;
};
/** During this read only, look up the earliest ID loaded at its start for this source and grant. Pass null for ticket-wide history. */
export type HistoryAnchor = (source: string, historyGrant: string, attempt: string | null) => string | undefined;
/** A newer revision exists, access has ended, or the stream has stopped. */
export type Notice = {
    status: 'changed';
    key: TicketKey;
    revision: number;
} | {
    status: 'denied' | 'lost';
};
/**
 * What the host gives to one viewer. Both reads return evidence that is already held, and a miss is `unavailable`.
 * They must not ask the tracker, wait for a budget or repair anything, because opening a ticket costs nothing.
 */
export type DetailReader = {
    /** After checking access, optionally return a bounded current window through the anchor. Never reuse old rows or cursors. */
    read(key: TicketKey, signal: AbortSignal, anchor?: HistoryAnchor): Promise<Snapshot | Failure>;
    earlier(key: TicketKey, source: string, cursor: string, signal: AbortSignal): Promise<Page | Failure>;
    /** Returns the function that ends it. */
    subscribe?(key: TicketKey, notice: (event: Notice) => void): () => void;
};
/**
 * closed and denied have no evidence. ready has the newest known evidence. With every other status the evidence is absent
 * or older, so offer no action. live says whether changes are announced.
 */
export type DetailState = {
    key: TicketKey | null;
    status: 'closed' | 'loading' | 'ready' | Failure['status'];
    live: boolean;
    revision: number | null;
    history: Record<string, History>;
};
/**
 * Hold the evidence of one selected ticket. Only the newest request of the current selection can change it.
 * An earlier page extends its own source and never changes the revision. Nothing is tried again by itself.
 */
export declare class TicketDetailController {
    #private;
    /** reader gives held evidence for this viewer, after the host checked access. changed gets each new state and may open or close a ticket itself. */
    constructor(reader: DetailReader, changed?: (state: DetailState) => void);
    /** A copy of what is known now. */
    get state(): DetailState;
    /** The sections at this time. Ask again when time passes, because a claim can run out without any change. */
    detail(atMs: number): Detail | null;
    /** Show another ticket, or the same one from the start. Returns false for a key without a full identity. */
    open(key: TicketKey): boolean;
    /** Replace a lost stream and read once. Dated evidence stays. Returns false during cleanup or without an open, authorized ticket. */
    reconnect(): boolean;
    /** Forget the ticket. Answers that are still on their way change nothing. */
    close(): void;
    /** Extend one source. A conflicting overlap leaves its cursor in place, marks a gap and returns false. */
    loadEarlier(source: string): Promise<boolean>;
}
export {};
