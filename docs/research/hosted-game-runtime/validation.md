# Graph review and validation

This is a proposed, unpromoted collection. The typed graph is [`graph.json`](graph.json), and the worker contracts are in [`tickets/`](tickets/). Current issue status, placement and execution progress are unknown here. Existing neighboring work includes core-bump #1596, publish-from-SHA #1597 and external browser/WASM runtime #1385; they are candidates for overlap review at intake, not asserted blockers without current evidence.

## Waves and capacity

| Wave | Ready after prerequisites | Count |
| --- | --- | --- |
| 1 | R1, R10 | 2 |
| 2 | R2, R3 | 2 |
| 3 | R4 | 1 |
| 4 | R5, R6 | 2 |
| 5 | R7, R8, R9 | 3 |
| 6 | R11 | 1 |

The dependency critical paths are R1 → R2 → R4 → R6 → R7/R8/R9 → R11 and R1 → R3 → R4 → R6 → R7/R8/R9 → R11, each six tickets. R5 also gates R11 but does not lengthen the longest path. Waves are a visualization of earliest readiness, not global barriers. R7–R9 can work in parallel except for shared lockfile/configuration edits recorded as symmetric `serializes_with` conflicts. At capacity three, the widest calculated wave fits in three slots before accounting for shared-write conflicts. Actual capacity must be re-read at execution.

If R10 discovers a House of Loki game, the graph has a conditional gate on R11: promotion must add the newly researched, separately scoped migration as a native prerequisite. Until then, no unknown ticket is represented as completed. R11 cannot claim acceptance based on inventory alone when a game build exists.

## Mechanical and semantic review

A local Python graph check loaded `graph.json` and confirmed unique IDs, exactly-once feature membership, safe existing ticket paths, valid complexity 1–5, unpromoted tracker mappings, resolved and non-self edges, symmetric serialization, no dependency cycles and reachability of R11 from every ticket. Its calculated waves are the table above. The graph is not a published `build-order.v1` document; continuous-build intake must validate configured lane labels/icons, approval SHA and live prerequisites before promotion. Do not create a legacy build root as a workaround.

Document-review lenses: coherence, feasibility, security, scope, adversarial and product. Findings addressed in this pack: shared-write conflicts include only applicable migrations; R3 owns standalone bootstrap and static-server proof; R2 restricts catalog publishing to a tested least-privilege principal; R4 pins multiplayer rooms to an exact release; R10 inventories before scoping an unknown migration; R11 proves zero build and publish invocations with a build-tool positive control. Remaining technical uncertainty: R1 must demonstrate full-graph integrity in supported browsers, and R11 must inspect the host-owned bump and merge scripts. The role and release revocation behavior of protected games prevents assuming offline access; R5 explicitly preserves fail-closed behavior.

These checks validate the proposed graph and wording, not an implementation or live tracker placement. Review and approve the final planning commit before publication; a subsequent edit requires re-approval.
