const text = (value) => typeof value === 'string' && value.trim() !== '';
const oneOf = (value, ...names) => names.includes(value);
const time = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
const keys = ['project', 'repository', 'ticket', 'generation'];
const copyKey = ({ project, repository, ticket, generation }) => ({ project, repository, ticket, generation });
/** Milliseconds since then. null when a time is missing or lies in the future, so an unknown age is never zero. */
const since = (then, atMs) => time(then) && then <= atMs ? atMs - then : null;
/**
 * Show the evidence of one selected ticket side by side. No source changes what another one says.
 * The result has no actions. Ask the host for a grant, also when a claim names this viewer.
 * @param selected - The ticket and opening that the drawer shows.
 * @param atMs - The viewer's time in milliseconds since the Unix epoch.
 * @returns `invalid` when the selection has no full identity or time.
 */
export function projectDetail(selected, atMs, sources) {
    const key = copyKey(selected);
    if (!keys.every(name => text(key[name])) || !time(atMs))
        return 'invalid';
    function section(reading, show) {
        if (!reading)
            return { status: 'unknown' };
        if (reading.status !== 'read')
            return { status: oneOf(reading.status, 'denied', 'missing', 'stale') ? reading.status : 'unavailable' };
        try {
            const { key: found, observedMs, value } = reading;
            // Another ticket's answer is not shown at all, not even as history.
            if (keys.some(name => name !== 'generation' && found[name] !== key[name]) || !text(found.generation))
                return { status: 'missing' };
            const current = found.generation === key.generation, shown = show(value, current, observedMs);
            if (shown !== undefined)
                return { status: current ? 'current' : 'historical', generation: found.generation,
                    observedMs: time(observedMs) ? observedMs : null, checkedAgoMs: since(observedMs, atMs), value: shown };
        }
        catch { /* One broken answer must not take the other sections with it. */ }
        return { status: 'unavailable' };
    }
    const list = (rows, show) => {
        const shown = Array.isArray(rows) ? rows.map(show) : [undefined];
        return shown.includes(undefined) ? undefined : shown;
    };
    const lifecycle = section(sources.lifecycle, ({ state, revision, delivered }) => {
        if (!oneOf(state, 'Open', 'Active', 'Done') || !text(revision))
            return;
        // Closing a ticket is no proof that its change arrived.
        return { state, revision, ...(state === 'Done' && { delivery: delivered === true ? 'confirmed' : 'unknown' }) };
    });
    const pull = section(sources.pull, ({ number, head }) => time(number) && text(head) ? { number, head } : undefined);
    const head = pull.status === 'current' ? pull.value.head : null;
    const assignment = section(sources.attempt, ({ id, worker, outcome }) => [id, worker].every(text) && oneOf(outcome, 'running', 'failed', 'stopped', 'finished', 'unknown') ? { id, worker, outcome } : undefined);
    /** Does a result belong to the head that the pull request owner reported? Two owners can have looked at different times, so another head is not always an older one. */
    const appliesTo = (its, current) => !current || head === null ? 'unknown' : its === head ? 'currentHead' : 'otherHead';
    return {
        key, atMs,
        // Its owner reports another opening. Usually this selection is old. It can also be a slow reader, so do not reopen in a loop.
        lifecycle: lifecycle.status === 'historical' ? { status: 'stale' } : lifecycle,
        admission: section(sources.admission, ({ admitted, reason }, current) => text(reason) ? { admitted: current && admitted === true, reason } : undefined),
        holds: section(sources.holds, (rows, current) => list(rows, ({ id, kind, reason, release, untilMs, restricted }) => {
            // Without its words a hold is hidden or damaged. Only its owner can say that it is hidden.
            if ((restricted !== true && ![id, reason, release].every(text)) || !oneOf(kind, 'paused', 'blocked', 'waiting') || (untilMs !== undefined && !(kind === 'waiting' && time(untilMs))))
                return;
            // Only a timed wait ends by itself.
            const active = current && (untilMs === undefined || untilMs > atMs);
            return restricted === true ? { kind, active, restricted: true } : { id, kind, active, reason, release, ...(untilMs !== undefined && { untilMs }) };
        })),
        steps: section(sources.steps, (rows, current) => list(rows, ({ id, needs }) => {
            const waitsFor = list(needs, ({ producer, milestone, met }) => [producer, milestone].every(text) ? { producer, milestone, met: met === true || met === false ? met : null } : undefined);
            // This says only that the needed results exist. The holds still stand next to it.
            return text(id) && waitsFor ? { id, ready: current && waitsFor.every(need => need.met === true), waitsFor: waitsFor.filter(need => need.met !== true) } : undefined;
        })),
        attempt: assignment,
        claim: section(sources.claim, ({ holder, acquiredMs, expiresMs }, current) => {
            if (!text(holder))
                return;
            const checked = sources.claim?.status === 'read' ? sources.claim.observedMs : null, seen = since(checked, atMs) !== null;
            // A start may be missing. One after the check or after the limit is impossible, so nothing in this claim can be trusted.
            const possible = acquiredMs == null || (since(acquiredMs, seen ? checked : atMs) !== null && !(time(expiresMs) && expiresMs <= acquiredMs));
            const state = !current ? 'historical' : !possible || !time(expiresMs) ? 'unknown' : expiresMs <= atMs ? 'expired' : seen ? 'valid' : 'unknown';
            // An old or expired claim names who had the work, not who has it.
            return { state, owner: state === 'valid' ? holder : null, lastHolder: holder, ageMs: since(acquiredMs, atMs), expiresMs: time(expiresMs) ? expiresMs : null };
        }),
        pull,
        checks: section(sources.checks, (rows, current) => list(rows, ({ name, head: its, result }) => [name, its].every(text) && oneOf(result, 'passed', 'failed', 'pending') ? { name, result, head: its, appliesTo: appliesTo(its, current) } : undefined)),
        review: section(sources.review, ({ head: its, state }, current) => text(its) && oneOf(state, 'outstanding', 'approved', 'changesRequested') ? { state, head: its, appliesTo: appliesTo(its, current) } : undefined),
        history: section(sources.history, ({ attempts, gap }) => {
            const shown = list(attempts, id => text(id) ? id : undefined);
            // Anything but a clear "no gap" is a gap.
            return shown && { attempts: shown, gap: gap !== false };
        }),
        replies: section(sources.replies, (rows, current, observedMs) => list(rows, reply => {
            const { id, attempt, worker, queued, receipt, endpoint } = reply;
            if (![id, attempt, worker].every(text))
                return;
            if (assignment.status === 'current' && assignment.value.id === attempt && assignment.value.worker !== worker)
                return { id, attempt, worker, delivery: 'unknown' };
            if (receipt?.message === id && receipt.attempt === attempt && text(receipt.turn))
                return { id, attempt, worker, delivery: 'consumed' };
            if (current && endpoint?.message === id && endpoint.attempt === attempt && endpoint.worker === worker &&
                endpoint.observedMs === observedMs && since(observedMs, atMs) !== null)
                return { id, attempt, worker, delivery: 'delivered' };
            return { id, attempt, worker, delivery: queued === true ? 'queued' : 'unknown' };
        })),
        progress: section(sources.progress, ({ attempt, turn, text: said }) => [attempt, turn, said].every(text) ? { attempt, turn, text: said } : undefined),
    };
}
