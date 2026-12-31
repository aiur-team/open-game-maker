import { readOrder } from './readOrder.js';
import { type Order } from './analyzeOrder.js';
type Saved = Extract<ReturnType<typeof readOrder>, {
    ok: true;
}>['value'];
type Roles = Saved['tickets'][number]['roles'];
type Input = Pick<Order, 'revision' | 'gates'> & {
    tickets: readonly {
        id: string;
        kind?: string;
        roles?: {
            [Name in keyof Roles]?: readonly string[];
        };
    }[];
    edges: readonly Order['edges'][number][];
};
type Check = (value: unknown) => boolean;
declare function invoke(input: unknown): {
    readonly ok: true;
    readonly value: {
        readonly holds: import("./analyzeOrder.js").Hold[];
        readonly revision: string;
        readonly tickets: ({
            roles: {
                explicit: string[];
                inherited: string[];
                suggested: string[];
            };
            kind?: undefined;
            id: string;
        } | {
            roles: {
                explicit: string[];
                inherited: string[];
                suggested: string[];
            };
            kind: string;
            id: string;
        })[];
        readonly gates: {
            key: string;
        }[];
        readonly edges: {
            kind: "contains" | "depends_on" | "gates" | "serializes_with" | "suggested_after";
            from: string;
            to: string;
        }[];
    };
    readonly code?: undefined;
} | {
    readonly ok: false;
    readonly code: "invalid";
    readonly value?: undefined;
};
type Reply = ReturnType<typeof invoke>;
/** @internal The SDK uses the same BO-04 wire shape as the CLI, with the owner's closed sets of kinds. */
export declare function reader(inputShape: Check, resultShape: Check): {
    parseIn: (value: unknown) => Input;
    parseOut: (reply: unknown) => Reply;
    invoke: typeof invoke;
};
export {};
