import { projectActivity } from "./selection.js";
const named = (s) => typeof s === 'string' && !!s.trim() && s.isWellFormed();
const time = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const unavailable = () => ({ kind: 'unavailable' });
const same = (a, b) => a.repository === b.repository && a.grant === b.grant &&
    a.executor === b.executor && a.epoch === b.epoch;
function age(read, pin) {
    const { asOfMs, maxAgeMs, activity, tracker, queue, order, control } = read;
    const pages = [activity, tracker, queue, order];
    if (!time(asOfMs) || !time(maxAgeMs) || !time(pin.generation) || (control && !same(pin, control)) ||
        ![pin.repository, pin.grant, pin.executor, pin.epoch, pin.revision, pin.queue, pin.queueRevision,
            pin.feature, pin.orderRevision].every(named))
        return;
    for (const page of pages) {
        if (!same(pin, page) || page.generation !== pin.generation || page.revision !== pin.revision ||
            page.coverage !== 'complete' || !time(page.observedMs) || page.observedMs > asOfMs ||
            asOfMs - page.observedMs > maxAgeMs)
            return;
    }
    return Math.max(...pages.map(page => asOfMs - page.observedMs));
}
function index(items, key) {
    if (!Array.isArray(items))
        return;
    const byKey = new Map();
    for (const item of items) {
        const id = key(item);
        if (!named(id) || byKey.has(id))
            return;
        byKey.set(id, item);
    }
    return byKey;
}
function closedAt(history) {
    const turn = history?.findLast(item => typeof item === 'object' && item !== null && 'event' in item &&
        (item.event === 'closed' || item.event === 'reopened'));
    if (turn && typeof turn === 'object' && 'event' in turn && turn.event === 'closed' && 'at' in turn &&
        typeof turn.at === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(turn.at))
        return Date.parse(turn.at);
}
function membership(pin, { data: reads, observedMs }) {
    const members = index(pin.members, row => row.id), tracker = index(reads, row => row.ref);
    if (!members || !tracker || members.size !== tracker.size)
        return;
    const seen = new Set(), byWork = new Map(), closed = new Map();
    for (const entry of members.values()) {
        const { ref, work, revision, generation } = entry, row = tracker.get(ref);
        if (!named(revision) || !named(generation) || seen.has(ref) || row?.kind !== 'ok' ||
            row.generation !== generation || row.revision !== revision || row.coverage.incarnation !== 'complete' ||
            row.coverage.labels !== 'complete' || row.coverage.history !== 'complete' ||
            typeof row.values.ready !== 'boolean' || !['Open', 'Active', 'Done'].includes(row.lifecycle))
            return;
        const launch = row.values.launch;
        if ((launch !== 'confirmed' && launch !== 'previous' && launch !== 'none') ||
            (row.lifecycle !== 'Done' && (row.lifecycle === 'Active') !== (launch === 'confirmed')))
            return;
        if (row.lifecycle === 'Done') {
            const at = closedAt(row.history);
            if (!time(at) || at > observedMs)
                return;
            closed.set(entry.id, { end: at, status: row.reason === 'not_planned' ? 'not_planned' : 'closed' });
        }
        seen.add(ref);
        if (work === null)
            continue;
        if (!named(work) || byWork.has(work))
            return;
        byWork.set(work, entry);
    }
    return { members, tracker, byWork, closed };
}
function positions(pin, { head, bindings }, { byWork, tracker }) {
    const bound = index(bindings, item => item.work);
    if (!bound || head.queue !== pin.queue || head.revision !== pin.queueRevision ||
        !index(head.order, key => key) || !index(head.holds, key => key))
        return;
    const required = new Set([...head.order, ...head.holds]);
    if (required.size !== bound.size)
        return;
    for (const work of required) {
        const entry = byWork.get(work), saved = bound.get(work);
        if (!entry || !saved || entry.ref !== saved.ref || entry.generation !== saved.generation)
            return;
    }
    const rank = new Map();
    for (const work of head.order) {
        const { ref, id } = byWork.get(work);
        if (tracker.get(ref).lifecycle === 'Open')
            rank.set(id, rank.size + 1);
    }
    return { rank, held: new Set(head.holds) };
}
function dependencies(pin, { members }, { view, bindings }) {
    const subjects = index(view.tickets, item => item.id), bound = index(bindings, item => item.id);
    if (view.revision !== pin.orderRevision || view.feature !== pin.feature || typeof view.complete !== 'boolean' ||
        !subjects || !bound || bound.size !== members.size || !members.has(view.feature) ||
        !Array.isArray(view.links) || !Array.isArray(view.holds))
        return;
    for (const { id, external, wave } of subjects.values()) {
        if (external !== !members.has(id) || (wave !== undefined && !time(wave)))
            return;
    }
    const held = new Map();
    for (const hold of view.holds) {
        if (!members.has(hold.ticket))
            return;
        if ('restricted' in hold) {
            if (hold.restricted !== true || view.complete)
                return;
            held.set(hold.ticket, 'outside');
        }
        else {
            if (!named(hold.on) || (hold.kind !== 'check' && hold.kind !== 'gate') ||
                (hold.kind === 'check' && !subjects.has(hold.on)))
                return;
            if (hold.kind === 'check' && !members.has(hold.on))
                held.set(hold.ticket, 'outside');
            else if (!held.has(hold.ticket))
                held.set(hold.ticket, 'unmet');
        }
    }
    const links = new Map();
    for (const { kind, from, to } of view.links) {
        if (!subjects.has(from) || !subjects.has(to))
            return;
        if (kind !== 'depends_on' || !members.has(from) || !members.has(to))
            continue;
        if (!links.has(from))
            links.set(from, []);
        links.get(from).push(to);
    }
    const graph = [];
    for (const { id, generation } of members.values()) {
        const binding = bound.get(id), subject = subjects.get(id);
        if (binding?.generation !== generation || !subject || subject.external)
            return;
        const dependency = held.get(id) ?? 'clear';
        // The owner revision and the board revision are independent pins in a single authorized read.
        const impact = binding.impact;
        graph.push({ repository: pin.repository, grant: pin.grant, revision: pin.revision, id, generation, dependency,
            ...(impact?.revision === view.revision && impact.authorized === true &&
                { impact: { count: impact.count, authorized: true, revision: pin.revision } }) });
    }
    return { graph, subjects, links };
}
function activity(read, pin, scope, ageMs, queue, order) {
    const { jobs, attempts, tickets, unavailable: missing } = read.activity.data;
    const items = index(tickets, ticket => ticket.id);
    if (!items || items.size !== scope.members.size || missing?.length ||
        !Array.isArray(jobs) || jobs.length || !Array.isArray(attempts))
        return;
    for (const attempt of attempts) {
        if (attempt.executor !== pin.executor || attempt.repository !== pin.repository ||
            attempt.grant !== pin.grant || attempt.revision !== pin.revision || attempt.kind !== 'ticket' ||
            scope.members.get(attempt.id)?.generation !== attempt.generation ||
            typeof attempt.stalled !== 'boolean' || (attempt.provider !== null && !named(attempt.provider)))
            return;
    }
    const safe = (items) => items.map(({ reason, step }) => {
        if (!named(reason) || (step !== undefined && !named(step)))
            throw new TypeError('Incomplete activity cause');
        return { reason, step };
    });
    const work = [];
    for (const ticket of tickets) {
        const entry = scope.members.get(ticket.id);
        if (!entry || entry.generation !== ticket.generation || !named(ticket.title) ||
            !Array.isArray(ticket.pauses) || !Array.isArray(ticket.blockers))
            return;
        const source = scope.tracker.get(entry.ref);
        if (source.lifecycle !== ticket.lifecycle || source.values.title !== ticket.title)
            return;
        const { id, generation, title, epic, feature, lane, lifecycle, repository, identity, pauses, blockers } = ticket;
        if (identity !== undefined && (identity.repository !== pin.repository || identity.grant !== pin.grant ||
            identity.kind !== 'ticket' || identity.id !== id || identity.generation !== generation))
            return;
        if ([epic, feature, lane].some(value => value !== undefined && !named(value)))
            return;
        const planning = { position: queue.rank.get(id) ?? null, pickup: source.values.ready === true };
        work.push({ id, generation, title, epic, feature, lane, lifecycle, repository, pauses: safe(pauses),
            blockers: safe(blockers), closure: scope.closed.get(id), planning, queueHeld: entry.work !== null && queue.held.has(entry.work) });
    }
    const { asOfMs, maxAgeMs } = read;
    const frame = { repository: pin.repository, grant: pin.grant, revision: pin.revision };
    return { access: [frame], asOfMs, maxAgeMs,
        snapshots: [{ ...frame, coverage: 'complete', observedMs: asOfMs - ageMs, jobs, tickets: work,
                attempts: attempts.map(({ id, generation, stalled, provider }) => ({ ...frame, id, generation, stalled, provider, kind: 'ticket' })),
                graph: order.graph }] };
}
function join(read, pin) {
    const ageMs = age(read, pin);
    if (ageMs === undefined)
        return;
    const scope = membership(pin, read.tracker);
    if (!scope)
        return;
    const queue = positions(pin, read.queue.data, scope);
    const order = dependencies(pin, scope, read.order.data);
    if (!order || !queue)
        return;
    const input = activity(read, pin, scope, ageMs, queue, order);
    if (!input)
        return;
    const result = projectActivity({ ...input, state: read.control?.state, action: read.control?.action });
    if (result.complete)
        return { result, input, scope, queue, order, ageMs };
}
/**
 * Supply the activity views with one authorized feature, before display filters.
 * Pass even an empty result to update on every change of access. No tracker payloads or queue keys.
 */
export function planningInput(read) {
    const empty = { access: [], snapshots: [], asOfMs: 0, maxAgeMs: 0 };
    try {
        return read.current ? join(read, read.current)?.input ?? empty : empty;
    }
    catch {
        return empty;
    }
}
function project(read, pin) {
    const joined = join(read, pin);
    if (!joined)
        return unavailable();
    const { result, scope, queue, order, ageMs } = joined;
    const visible = new Set(result.rows.map(row => row.identity.id));
    const rows = result.rows.map((row, i) => {
        const id = row.identity.id, entry = scope.members.get(id);
        const tracker = scope.tracker.get(entry.ref);
        const pickup = tracker.values.ready === true;
        const qpos = queue.rank.get(id) ?? null;
        const sec = row.lifecycle === 'Active' ? 'now' : row.lifecycle === 'Done' ? 'hist' :
            row.planning.section;
        const cue = sec === 'plan' && (qpos !== null || row.queueHeld || row.blocked) ?
            { held: row.queueHeld ? 'Queue hold' : null, waitAny: row.blocked === true } : null;
        const ord = row.end === undefined ? qpos ?? queue.rank.size + i + 1 : -row.end;
        return { ...row, id, sec, pickup, qpos, cue, ord,
            deps: (order.links.get(id) ?? []).filter(key => visible.has(key)),
            wave: read.order.data.view.complete ? order.subjects.get(id).wave : undefined };
    });
    const sections = {
        plan: rows.filter(row => row.sec === 'plan').sort((a, b) => a.ord - b.ord),
        nq: rows.filter(row => row.sec === 'nq'), now: rows.filter(row => row.sec === 'now'),
        hist: rows.filter(row => row.sec === 'hist').sort((a, b) => a.ord - b.ord),
    };
    return { kind: 'ready', epoch: pin.epoch, generation: pin.generation, ageMs, state: result.state,
        orderRevision: pin.orderRevision, orderComplete: read.order.data.view.complete,
        queueRevision: pin.queueRevision, sections };
}
/**
 * Project already authorized ticket reads for one board. No I/O, edits, claims or dispatch authority.
 * @param read - Current pin, owner pages and optional same-view controls. Times are milliseconds.
 * @returns Section rows with rank before filtering. On unavailable the caller must clear the entire view.
 */
export function projectPlanning(read) {
    try {
        return read.current ? project(read, read.current) : unavailable();
    }
    catch {
        return unavailable();
    }
}
