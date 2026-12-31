declare const kinds: readonly ["depends_on", "gates", "contains", "serializes_with", "suggested_after"];
type Edge = {
    kind: typeof kinds[number];
    from: string;
    to: string;
};
/** @internal Shared by the graph parser and the typed read binding. */
export declare function isEdgeKind(value: unknown): value is Edge['kind'];
/**
 * Read a decoded build plan, resolve ticket references and propagate inherited roles.
 * Reject invalid edges and report dependency or containment cycles with their closing path.
 * Only planning data survives. Permissions and computed waves are excluded.
 */
export declare function readOrder(input: unknown): {
    readonly ok: true;
    readonly value: {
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
        readonly edges: Edge[];
    };
    readonly path?: undefined;
    readonly message?: undefined;
    readonly cycle?: undefined;
} | {
    readonly ok: false;
    readonly path: string;
    readonly message: string;
    readonly cycle: string[] | undefined;
    readonly value?: undefined;
};
export {};
