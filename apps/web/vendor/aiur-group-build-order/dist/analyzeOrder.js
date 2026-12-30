const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sorted = (values) => [...values].sort(lexical);
/**
 * Compute dependency waves, a critical path, serialization conflicts and unmet checks or gates.
 * Verified results must match the plan revision. A wave position never grants permission to start.
 */
export function analyzeOrder({ revision, tickets, gates, edges }, verified) {
    const invalid = (path, message) => ({ ok: false, path, message });
    if (verified && verified.revision !== revision)
        return invalid('verified.revision', 'Stale revision');
    const needs = new Map(tickets.map(({ id }) => [id, new Set()]));
    const gateKeys = new Set(gates.map(gate => gate.key));
    const checked = new Set(verified?.checks), opened = new Set(verified?.gates);
    const conflicts = new Map(), holds = new Map();
    function hold(ticket, on, kind) { holds.set(JSON.stringify([ticket, kind, on]), { ticket, on, kind }); }
    for (const [i, { kind, from, to }] of edges.entries()) {
        if (!needs.has(from))
            return invalid('edges[' + i + '].from', 'Unknown ticket');
        if (kind === 'gates' ? !gateKeys.has(to) : !needs.has(to))
            return invalid('edges[' + i + '].to', 'Unknown target');
        if (kind === 'depends_on') {
            needs.get(from).add(to);
            if (!checked.has(to))
                hold(from, to, 'check');
        }
        else if (kind === 'gates') {
            if (!opened.has(to))
                hold(from, to, 'gate');
        }
        else if (kind === 'serializes_with') {
            const pair = sorted([from, to]);
            conflicts.set(JSON.stringify(pair), pair);
        }
        // contains and suggested_after describe the plan but never change its order.
    }
    // Take every ticket whose prerequisites are all in earlier waves.
    const depth = new Map(), waves = [];
    let left = sorted(needs.keys());
    while (left.length) {
        const wave = left.filter(id => [...needs.get(id)].every(need => depth.has(need)));
        if (!wave.length) {
            // Everything left waits on something left, so following it must repeat a ticket.
            const trail = [left[0]];
            for (;;) {
                const next = sorted(needs.get(trail.at(-1))).find(need => !depth.has(need));
                const start = trail.indexOf(next);
                if (start < 0) {
                    trail.push(next);
                    continue;
                }
                const loop = trail.slice(start), first = loop.indexOf(sorted(loop)[0]);
                const cycle = [...loop.slice(first), ...loop.slice(0, first), loop[first]];
                return { ...invalid('edges', 'Cycle'), cycle };
            }
        }
        for (const id of wave)
            depth.set(id, waves.length);
        waves.push(wave);
        left = left.filter(id => !depth.has(id));
    }
    // Walk back from the last wave. The smallest ID wins each tie.
    const criticalPath = [];
    for (let id = waves.at(-1)?.[0]; id !== undefined;) {
        criticalPath.unshift(id);
        const before = depth.get(id) - 1;
        id = sorted(needs.get(id)).find(need => depth.get(need) === before);
    }
    return {
        ok: true, revision, waves, criticalPath,
        conflicts: [...conflicts.values()].sort((a, b) => lexical(a[0], b[0]) || lexical(a[1], b[1])),
        holds: [...holds.values()].sort((a, b) => lexical(a.ticket, b.ticket) || lexical(a.kind, b.kind) || lexical(a.on, b.on)),
    };
}
