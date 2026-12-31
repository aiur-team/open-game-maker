import { readOrder, isEdgeKind } from "./readOrder.js";
import { analyzeOrder } from "./analyzeOrder.js";
function invoke(input) {
    const order = readOrder(input);
    if (order.ok) {
        // A saved plan supplies no independent evidence that a check or gate passed.
        const analysis = analyzeOrder(order.value);
        if (analysis.ok)
            return { ok: true, value: { ...order.value, holds: analysis.holds } };
    }
    return { ok: false, code: 'invalid' };
}
/** @internal The SDK uses the same BO-04 wire shape as the CLI, with the owner's closed sets of kinds. */
export function reader(inputShape, resultShape) {
    function parseIn(value) {
        if (inputShape(value) && value.edges.every(edge => isEdgeKind(edge.kind)))
            return value;
        throw new TypeError('Invalid saved order');
    }
    function parseOut(reply) {
        if (!reply || typeof reply !== 'object' || !('ok' in reply))
            throw new TypeError('Missing saved order reply');
        const keys = Object.keys(reply);
        if (keys.length !== 2 || !keys.includes('ok'))
            throw new TypeError('Unexpected reply fields');
        if (reply.ok === false && keys.includes('code') && 'code' in reply && reply.code === 'invalid') {
            return { ok: false, code: 'invalid' };
        }
        if (reply.ok === true && keys.includes('value') && 'value' in reply && resultShape(reply.value)) {
            const value = reply.value;
            if (value.edges.every(edge => isEdgeKind(edge.kind)) &&
                value.holds.every(hold => hold.kind === 'check' || hold.kind === 'gate'))
                return { ok: true, value };
        }
        throw new TypeError('Invalid saved order reply');
    }
    return { parseIn, parseOut, invoke };
}
