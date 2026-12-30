/** Selected operation metadata for offline discovery. No planner, renderer or command host is loaded. */
export declare const orderShow: {
    readonly effect: "read";
    readonly inputSchema: {
        type: string;
        properties: Record<string, object>;
        required: string[];
        additionalProperties: boolean;
    };
    readonly resultSchema: {
        type: string;
        properties: Record<string, object>;
        required: string[];
        additionalProperties: boolean;
    };
    readonly errorCodes: readonly ["invalid"];
    readonly examples: readonly [{
        readonly input: {
            readonly revision: "r7";
            readonly tickets: readonly [{
                readonly id: "A";
            }];
            readonly gates: readonly [{
                readonly key: "review";
            }];
            readonly edges: readonly [{
                readonly kind: "gates";
                readonly from: "A";
                readonly to: "review";
            }];
        };
        readonly result: {
            readonly tickets: readonly [{
                readonly id: "A";
                readonly roles: {
                    readonly explicit: readonly [];
                    readonly inherited: readonly [];
                    readonly suggested: readonly [];
                };
            }];
            readonly holds: readonly [{
                readonly ticket: "A";
                readonly on: "review";
                readonly kind: "gate";
            }];
            readonly revision: "r7";
            readonly gates: readonly [{
                readonly key: "review";
            }];
            readonly edges: readonly [{
                readonly kind: "gates";
                readonly from: "A";
                readonly to: "review";
            }];
        };
    }, {
        readonly input: {
            readonly gates: readonly [];
            readonly revision: "r7";
            readonly tickets: readonly [{
                readonly id: "A";
            }];
            readonly edges: readonly [{
                readonly kind: "gates";
                readonly from: "A";
                readonly to: "review";
            }];
        };
        readonly error: "invalid";
    }];
    readonly cli: {
        readonly path: readonly ["order", "show"];
        readonly options: {
            readonly file: {
                type: string;
            };
        };
        readonly sources: readonly ["file", "stdin"];
        readonly help: "Read a saved build order and show blocked work.";
        readonly example: "aiur order show --stdin --json";
        readonly entryRef: "build-order/show";
    };
    readonly owner: "group-build-order";
    readonly operation: "order.show";
    readonly major: 1;
};
/**
 * Select one read of a graph the caller already holds. Only the host reads the source.
 * @param validateOperation - The trusted Shared Contracts validator used to select this declaration.
 * @returns An installer binding. Load it on dispatch or pass its loaded owner to the SDK.
 */
export declare function bindOrderShow(validateOperation: (value: unknown) => unknown): {
    /** Load the local reader only after the installer selects the trusted entry. */
    load(): Promise<{
        parseIn: (value: unknown) => Pick<import("./analyzeOrder.js").Order, "gates" | "revision"> & {
            tickets: readonly {
                id: string;
                kind?: string;
                roles?: { [Name in "explicit" | "inherited" | "suggested"]?: readonly string[]; };
            }[];
            edges: readonly import("./analyzeOrder.js").Order["edges"][number][];
        };
        parseOut: (reply: unknown) => {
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
        invoke: (input: unknown) => {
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
        id: "order.show";
        owner: "group-build-order";
        operation: "order.show";
        major: 1;
    }>;
    owner: "group-build-order";
    operation: "order.show";
    major: 1;
};
