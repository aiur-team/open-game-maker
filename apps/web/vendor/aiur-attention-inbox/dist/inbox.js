const text = (value) => typeof value === 'string' && value.trim() !== '' && value.isWellFormed();
const known = (source) => source === 'requests' || source === 'incidents' || source === 'revisions';
const objectKey = ({ project, source, object }) => JSON.stringify([project, source, object]);
function valid({ projects, sources, nowMs, limit }) {
    return Array.isArray(projects) && projects.length > 0 && [...projects].every(text) &&
        Array.isArray(sources) && sources.length > 0 && [...sources].every(known) &&
        Number.isSafeInteger(limit) && limit > 0 && Number.isSafeInteger(nowMs) && nowMs >= 0;
}
function read(project, reader) {
    try {
        const page = reader?.(project);
        if (page === 'forbidden')
            return page;
        return page && page !== 'unavailable' && Array.isArray(page.items) ? page : 'unavailable';
    }
    catch {
        return 'unavailable';
    }
}
/**
 * List unresolved references oldest first, breaking ties by scoped origin. Viewing takes no case.
 * @param query - Requested projects and sources, current epoch milliseconds and a positive row limit.
 * @param readers - Trusted adapters check the caller on each read, including forwarded origins.
 * Revision work requires its own current assignment read and cannot be forwarded.
 * Each requested project and source pair is read once. A forbidden pair contributes no data or gap.
 * @returns Denied for invalid, empty or entirely forbidden scope. Missing pages, disputed revisions
 * and a page cut leave gaps. An open revision stays visible when contradicted or older than another
 * observation. Absence never confirms resolution. Unknown or future creation times give null age.
 */
export function inbox(query, readers) {
    if (!valid(query))
        return 'denied';
    const { projects, nowMs, limit } = query;
    const sources = [...new Set(query.sources)].sort();
    const rows = new Map(), closed = new Set(), latest = new Map();
    const gaps = [];
    let allowed = false;
    for (const project of [...new Set(projects)].sort()) {
        // Know all refusals before accepting a forwarded copy, regardless of reader order.
        const pages = new Map();
        for (const source of sources) {
            const page = read(project, readers[source]);
            if (page !== 'forbidden')
                pages.set(source, page);
        }
        for (const [by, page] of pages) {
            allowed = true;
            if (page === 'unavailable') {
                gaps.push({ kind: 'source', project, source: by });
                continue;
            }
            let complete = page.complete === true;
            for (const item of page.items) {
                if (text(item?.project) && item.project !== project)
                    continue;
                const { source, object, revision, createdMs, open, proven } = item ?? {};
                if (known(source) && !pages.has(source))
                    continue;
                if (item?.project !== project || !known(source) || !text(object) ||
                    !Number.isSafeInteger(revision) || revision < 1 || typeof open !== 'boolean' ||
                    (source !== by && (source === 'revisions' || by === 'revisions' || proven !== true))) {
                    if (open !== false)
                        complete = false;
                    continue;
                }
                const link = { project, source, object, revision };
                const key = JSON.stringify([project, source, object, revision]), family = objectKey(link);
                latest.set(family, Math.max(latest.get(family) ?? 0, revision));
                if (!open) {
                    closed.add(key);
                    continue;
                }
                const ageMs = Number.isSafeInteger(createdMs) && createdMs !== null && createdMs >= 0 && createdMs <= nowMs
                    ? nowMs - createdMs : null;
                const prior = rows.get(key);
                if (!prior || (ageMs ?? -1) > (prior.ageMs ?? -1))
                    rows.set(key, { link, ageMs });
            }
            if (!complete)
                gaps.push({ kind: 'source', project, source: by });
        }
    }
    if (!allowed)
        return 'denied';
    const sorted = [...rows].sort(([a, left], [b, right]) => (right.ageMs ?? -1) - (left.ageMs ?? -1) || (a < b ? -1 : a > b ? 1 : 0));
    for (const [key, { link }] of sorted) {
        if (closed.has(key) || latest.get(objectKey(link)) > link.revision)
            gaps.push({ kind: 'conflict', link });
    }
    if (sorted.length > limit)
        gaps.push({ kind: 'more' });
    return { rows: sorted.slice(0, limit).map(([, row]) => row), gaps };
}
