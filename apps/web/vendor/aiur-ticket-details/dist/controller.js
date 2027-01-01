// Follows packages/aiur-ticket-detail/src/controller.mjs of Aiur V0 at be8676b3 (MIT, Aiur contributors): one request at a time, checked by identity.
import { projectDetail } from "./detail.js";
const names = ['project', 'repository', 'ticket', 'generation'];
const copyKey = ({ project, repository, ticket, generation }) => ({ project, repository, ticket, generation });
const sameKey = (a, b) => names.every(name => a[name] === b[name]);
const text = (value) => typeof value === 'string' && value.trim() !== '';
const count = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
const failure = (status) => status === 'denied' || status === 'missing' || status === 'stale' ? status : 'unavailable';
/** Only an exact overlap with the visible window may be omitted. A repeated ID within one answer is ambiguous. */
function copyHistory({ entries, cursor, gap }, scoped = false, visible) {
    if (!Array.isArray(entries))
        throw Error('damaged history');
    const known = new Map();
    for (const row of visible ?? [])
        known.set(row.id, known.has(row.id) ? 'duplicate' : row);
    const seen = new Set(), copied = [];
    for (const { id, attempt, atMs, text: said } of entries) {
        if (!text(id) || typeof said !== 'string')
            throw Error('damaged entry');
        if (seen.has(id))
            gap = true;
        seen.add(id);
        // Only an explicit null identifies ticket-wide history. The display fallback cannot establish continuity.
        if (scoped && attempt !== null && !text(attempt))
            gap = true;
        const row = { id, attempt: text(attempt) ? attempt : null, atMs: count(atMs) ? atMs : null, text: said };
        const other = known.get(id);
        if (!other)
            copied.push(row);
        else if (other === 'duplicate' || other.attempt !== row.attempt || other.text !== row.text || other.atMs !== row.atMs)
            gap = true;
    }
    if (cursor !== null && !text(cursor))
        throw Error('damaged cursor');
    // Anything but a clear "no gap" is a gap.
    return { entries: copied, cursor, gap: gap !== false };
}
function firstAnchor([first]) {
    if (first && first.id.length <= 256)
        return { id: first.id, attempt: first.attempt };
}
/**
 * Hold the evidence of one selected ticket. Only the newest request of the current selection can change it.
 * An earlier page extends its own source and never changes the revision. Nothing is tried again by itself.
 */
export class TicketDetailController {
    #reader;
    #changed;
    /** Each opening has its own object, so a late callback finds that its opening is over. */
    #key = null;
    #status = 'closed';
    #snapshot = null;
    #history = new Map();
    /** A damaged replacement can retire older rows without supplying a usable snapshot. */
    #historyFloor = 0;
    #pages = new Map();
    #request = null;
    #cleaning = false;
    /** The highest announced revision. */
    #wanted = 0;
    #stream = null;
    /** reader gives held evidence for this viewer, after the host checked access. changed gets each new state and may open or close a ticket itself. */
    constructor(reader, changed) {
        this.#reader = reader;
        this.#changed = changed;
    }
    /** A copy of what is known now. */
    get state() {
        const history = [...this.#history].map(([source, { entries, cursor, gap, failed }]) => [source, { entries: entries.map(entry => ({ ...entry })), cursor, gap: gap || !!failed }]);
        return { key: this.#key && copyKey(this.#key), status: this.#status, live: !!this.#stream,
            revision: this.#snapshot?.revision ?? null, history: Object.fromEntries(history) };
    }
    /** The sections at this time. Ask again when time passes, because a claim can run out without any change. */
    detail(atMs) {
        const shown = this.#key && this.#snapshot && projectDetail(this.#key, atMs, this.#snapshot.sources);
        return shown === 'invalid' ? null : shown;
    }
    /** Show another ticket, or the same one from the start. Returns false for a key without a full identity. */
    open(key) {
        if (!names.every(name => text(key[name])))
            return false;
        this.#select(copyKey(key), 'loading');
        return true;
    }
    /** Replace a lost stream and read once. Dated evidence stays. Returns false during cleanup or without an open, authorized ticket. */
    reconnect() {
        if (!this.#key || this.#status === 'denied' || this.#cleaning)
            return false;
        this.#select(this.#key, 'loading');
        return true;
    }
    /** Forget the ticket. Answers that are still on their way change nothing. */
    close() {
        if (this.#status === 'closed')
            return;
        this.#select(null, 'closed');
    }
    /** Extend one source. A conflicting overlap leaves its cursor in place, marks a gap and returns false. */
    async loadEarlier(source) {
        const known = this.#history.get(source), key = this.#key;
        if (this.#status !== 'ready' || !key || !known?.cursor || this.#pages.has(source))
            return false;
        const { cursor } = known, request = new AbortController(), { revision, historyGrant } = this.#snapshot;
        this.#pages.set(source, request);
        let page;
        try {
            page = await this.#reader.earlier(copyKey(key), source, cursor, request.signal);
        }
        catch {
            page = { status: 'unavailable' };
        }
        if (this.#pages.get(source) !== request)
            return false;
        this.#pages.delete(source);
        if (page?.status === 'denied') {
            this.#deny();
            return false;
        }
        let next;
        try {
            if (page.status === 'read' && sameKey(page.key, key) && page.source === source && page.asked === cursor &&
                count(page.revision) && page.revision <= revision &&
                (!historyGrant || (page.historyGrant === historyGrant && page.revision === revision)))
                next = copyHistory(page, !!historyGrant, known.entries);
        }
        catch { /* A damaged page is a gap. */ }
        const added = !!next && !next.gap && next.cursor !== cursor;
        if (added) {
            const older = next.entries;
            const anchor = !older.length ? known.anchor : historyGrant && !known.gap ? firstAnchor(older) : undefined;
            this.#history.set(source, { entries: [...older, ...known.entries], cursor: next.cursor, gap: known.gap, anchor });
        }
        else
            this.#history.set(source, { ...known, failed: true, anchor: undefined });
        this.#tell();
        return added;
    }
    #tell() { this.#changed?.(this.state); }
    #disconnect() {
        const stream = this.#stream;
        this.#stream = null;
        try {
            stream?.stop?.();
        }
        catch { /* It is not listened to any more. */ }
    }
    /** Detach the old visit before calling the host. Only a reconnect keeps the same key object and history. */
    #select(key, status) {
        const request = this.#request, pages = status === 'loading' && key === this.#key ? null : this.#pages;
        this.#key = key;
        this.#status = status;
        this.#request = null;
        if (pages) {
            this.#pages = new Map();
            this.#snapshot = null;
            this.#history.clear();
            this.#historyFloor = this.#wanted = 0;
        }
        const cleaning = this.#cleaning;
        this.#cleaning = true;
        try {
            this.#disconnect();
            request?.abort();
            if (pages)
                for (const page of pages.values())
                    page.abort();
        }
        finally {
            this.#cleaning = cleaning;
        }
        if (this.#key !== key || this.#status !== status)
            return;
        if (status === 'loading')
            this.#connect();
        else
            this.#tell();
    }
    #dropPages() {
        const pages = [...this.#pages.values()];
        this.#pages.clear();
        for (const page of pages)
            page.abort();
    }
    #deny() {
        this.#select(this.#key, 'denied');
    }
    #connect() {
        const key = this.#key, stream = {};
        // Listen first, so no change falls between the read and the stream.
        if (this.#reader.subscribe) {
            this.#stream = stream;
            try {
                const stop = this.#reader.subscribe(copyKey(key), event => { if (this.#stream === stream)
                    this.#notice(event); });
                if (this.#stream === stream)
                    stream.stop = stop;
                else
                    stop();
            }
            catch {
                if (this.#stream === stream)
                    this.#stream = null;
            }
        }
        if (this.#key === key && this.#status !== 'denied')
            void this.#read();
    }
    #notice(event) {
        if (event.status === 'denied')
            return this.#deny();
        if (event.status !== 'changed') {
            this.#disconnect();
            return this.#tell();
        }
        if (!sameKey(event.key, this.#key) || !count(event.revision) || event.revision <= Math.max(this.#wanted, this.#snapshot?.revision ?? 0))
            return;
        this.#wanted = event.revision;
        void this.#read();
    }
    /** Read once. While a read runs, announcements only raise the wanted revision, so a burst costs one more read at most. */
    async #read() {
        if (this.#request)
            return;
        const request = this.#request = new AbortController(), key = this.#key, asked = this.#wanted;
        this.#status = 'loading';
        this.#tell();
        // The host can open another ticket at any call above or below.
        if (this.#request !== request)
            return;
        let answer;
        const args = [copyKey(key), request.signal];
        const grant = this.#snapshot?.historyGrant;
        // A pending page may move the displayed range while this read is in flight.
        const anchors = new Map();
        if (grant) {
            for (const [source, { anchor }] of this.#history)
                if (anchor)
                    anchors.set(source, anchor);
        }
        if (anchors.size)
            args.push((source, current, attempt) => {
                if (this.#request !== request || grant !== current)
                    return;
                const anchor = anchors.get(source);
                if (anchor && anchor.attempt === attempt)
                    return anchor.id;
            });
        try {
            answer = await this.#reader.read(...args);
        }
        catch {
            answer = { status: 'unavailable' };
        }
        if (this.#request !== request)
            return;
        this.#request = null;
        if (answer?.status === 'denied')
            return this.#deny();
        const previous = this.#history;
        this.#status = answer?.status === 'read' ? this.#keep(answer, key) : failure(answer?.status);
        // A ticket that is gone has no older evidence to show.
        if (this.#status === 'missing') {
            this.#snapshot = null;
            this.#history = new Map();
        }
        if (this.#history !== previous) {
            // Finish replacing the window first. An abort handler may immediately revoke access or open another ticket.
            this.#dropPages();
            if (this.#key !== key || this.#status === 'denied' || this.#request)
                return;
        }
        if ((this.#snapshot?.revision ?? -1) < this.#wanted) {
            // Something newer was announced during this read. If it was announced before, this answer is all there is, so do not try again.
            if (asked < this.#wanted)
                return void this.#read();
            if (this.#status === 'ready')
                this.#status = 'stale';
        }
        this.#tell();
    }
    /** Another ticket, another opening or an older revision never replaces what is shown. */
    #keep(answer, key) {
        try {
            const { revision } = answer, before = this.#snapshot?.revision;
            if (!sameKey(answer.key, key))
                return 'stale';
            const historyGrant = text(answer.historyGrant) ? answer.historyGrant : undefined;
            const previous = this.#snapshot?.historyGrant;
            const stale = !count(revision) || revision < Math.max(before ?? 0, this.#historyFloor);
            // Withdraw the old window before validating any sibling source. A changed grant also invalidates a lagging page.
            if (previous !== historyGrant || (historyGrant && !stale))
                this.#history = new Map();
            if (stale)
                return 'stale';
            if (historyGrant || previous)
                this.#historyFloor = revision;
            if (!answer.sources || typeof answer.sources !== 'object')
                return 'unavailable';
            const history = new Map();
            for (const [source, rows] of Object.entries(answer.history)) {
                const fresh = copyHistory(rows, !!historyGrant);
                // Each window anchors its own first row. An earlier grant or attempt never supplies one, and a read without a grant gets no hint.
                if (!fresh.gap)
                    fresh.anchor = firstAnchor(fresh.entries);
                history.set(source, fresh);
            }
            this.#snapshot = { revision, sources: structuredClone(answer.sources), historyGrant };
            // A scoped reader supplies the whole visible window, even on a same-revision grant change.
            if (revision !== before || historyGrant || previous)
                this.#history = history;
            return 'ready';
        }
        catch {
            return 'unavailable';
        }
    }
}
