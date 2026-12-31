import { randomUUID } from 'node:crypto';
const caseId = ({ project, source, object, revision }) => JSON.stringify([project, source, object, revision]);
const text = (value) => typeof value === 'string' && value.trim().length > 0 && value.isWellFormed();
/**
 * Claim the current open revision as the authenticated actor. Only an operator may replace a receipt.
 * @param input - The exact inbox link and retry key. Reassignment names the next handler and prior receipt.
 * @param store - Supplies current grants on every attempt, including a retry after a lost reply.
 * @returns A routing receipt only. Retry uncertainty with the same input. No answer or delivery is implied.
 */
export function takeCase(input, store) {
    const { project, source, object, revision } = input.link ?? {};
    const { key } = input;
    const reassign = input.reassign === undefined ? undefined : {
        handler: input.reassign?.handler, receipt: input.reassign?.receipt,
    };
    if (!text(project) || !text(object) || !text(key) || (source !== 'requests' && source !== 'incidents' && source !== 'revisions') ||
        !Number.isSafeInteger(revision) || revision < 1 ||
        (reassign && (!text(reassign.handler) || !text(reassign.receipt))))
        return 'denied';
    const link = { project, source, object, revision };
    const id = caseId(link);
    try {
        const result = store.transact(link, (routes, { actor, current, allowed, canReassign }) => {
            const handler = reassign?.handler ?? actor;
            if (!text(actor) || current.project !== project || current.source !== source || current.object !== object ||
                allowed(actor) !== true || (reassign && (canReassign !== true || allowed(handler) !== true)))
                return 'denied';
            if (current.revision !== revision || current.open !== true)
                return 'stale';
            const prior = routes.get(id);
            if (prior && caseId(prior.link) !== id)
                return 'stale';
            if (source === 'revisions' && (!text(current.author) || (!prior && actor !== current.author)))
                return 'denied';
            const replaces = reassign?.receipt ?? null;
            if (prior && prior.actor === actor && prior.key === key) {
                if (prior.handler !== handler || prior.replaces !== replaces)
                    return 'taken';
                return { handler, receipt: prior.receipt, fresh: false };
            }
            if (reassign) {
                if (!prior || prior.receipt !== replaces || prior.handler === handler)
                    return 'stale';
            }
            else if (prior)
                return 'taken';
            const receipt = randomUUID();
            routes.set(id, { link, actor, key, handler, receipt, replaces });
            return { handler, receipt, fresh: true };
        });
        if (typeof result === 'string')
            return result;
        const { handler, receipt } = result;
        if (result.fresh)
            store.notify?.({ link: { ...link }, handler, receipt });
        return { handler, receipt };
    }
    catch {
        return 'uncertain';
    }
}
/**
 * Show the author or reassigned handler their current revision work, without claiming or notifying.
 * @param owner - A fresh request.revisions page from this project. Never infer completion from a page cut or stale assignment.
 * @param store - Recheck each reference, author, reader grant and assignment in one transaction.
 */
export function revisionCases(project, owner, store) {
    if (owner === 'forbidden')
        return 'forbidden';
    if (typeof owner === 'string' || owner.coverage.complete !== true)
        return 'unavailable';
    if (!text(project) || project !== owner.project)
        return 'forbidden';
    const items = [];
    let complete = owner.next === undefined && owner.after === undefined;
    let reader;
    try {
        for (const { reference, revision, author } of owner.items) {
            const link = { project, source: 'revisions', object: reference, revision };
            const id = caseId(link);
            const visible = store.transact(link, (routes, { actor, current, allowed }) => {
                if (!text(actor) || allowed(actor) !== true || (reader !== undefined && actor !== reader))
                    return 'denied';
                reader = actor;
                if (current.open !== true || caseId(current) !== id || !text(author) || current.author !== author)
                    return 'stale';
                const prior = routes.get(id);
                if (prior && (caseId(prior.link) !== id || !text(prior.receipt)))
                    return 'stale';
                const handler = prior?.handler ?? author;
                if (!text(handler) || allowed(handler) !== true)
                    return 'stale';
                return handler === actor;
            });
            if (visible === 'denied')
                return 'forbidden';
            if (visible === 'unavailable')
                return 'unavailable';
            if (visible === 'stale')
                complete = false;
            if (visible === true)
                items.push({ ...link, open: true, createdMs: null });
        }
    }
    catch {
        return 'unavailable';
    }
    return { complete, items };
}
