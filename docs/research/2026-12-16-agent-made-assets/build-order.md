# Agent-made asset intake build order

[Research and policy](README.md) · [Dependency graph](graph.json) · [Origin issue #3212](https://github.com/its-everdred/open-game-maker/issues/3212)

The P1 path delivers the record writer, rights checks, both migrations and removal of their two legacy exceptions. Producer integration and catalogue reuse can follow without holding up #1961. Native dependencies enforce prerequisites. Queue labels set priority within the ready work.

| Wave | Ticket                                                                                                                                       | Priority | Depends on     |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------- |
| 1    | [Record and register agent-made assets](tickets/A.md) · [Core #3214](https://github.com/its-everdred/open-game-maker/issues/3214)            | P1       | Research #3212 |
| 2    | [Verify provenance at commit and publish](tickets/B.md) · [Core #3215](https://github.com/its-everdred/open-game-maker/issues/3215)          | P1       | A, core #3103  |
| 2    | [Capture Sprite Forge and pack variant provenance](tickets/C.md) · [Core #3217](https://github.com/its-everdred/open-game-maker/issues/3217) | P2       | A              |
| 2    | [Carry image mock provenance into games](tickets/D.md) · [Core #3218](https://github.com/its-everdred/open-game-maker/issues/3218)           | P2       | A              |
| 2    | [Capture audio and hand-built asset provenance](tickets/E.md) · [Core #3219](https://github.com/its-everdred/open-game-maker/issues/3219)    | P2       | A              |
| 3    | [Migrate Blobs VS Blocks](tickets/F.md) · Open Games #1963                                                                                   | P1       | B              |
| 3    | [Migrate RestoreBound](tickets/G.md) · Open Games #1964                                                                                      | P1       | B              |
| 4    | [Remove the legacy rights exceptions](tickets/H.md) · [Core #3216](https://github.com/its-everdred/open-game-maker/issues/3216)              | P1       | F, G           |
| 5    | [Catalogue approved assets for reuse](tickets/I.md) · [Core #3220](https://github.com/its-everdred/open-game-maker/issues/3220)              | P2       | C, D, E, H     |

Open Games #1961 remains the migration umbrella. F and G each own one game. H owns the removal in core and supplies the umbrella's exit evidence. I owns the full generation-to-reuse proof including one migrated, eligible asset.

The wave widths are 1, 4, 2, 1 and 1. With four available workers, wave 2 can run concurrently after A because #3103 has landed. With fewer slots, staff B first and keep the producer work parallel where capacity permits. The unweighted critical path is A → B → F or G → H → I, plus the external prerequisites on A and B. C, D and E can start as soon as A lands. F and G can begin once B finishes, even while producers are in flight. The migration uses A's shared writer directly.

## Validation and discovery

- Every implementation unit has one owner, its own write surface, a worked example and observable acceptance. Queue labels never substitute for missing dependency edges.
- Keep refinements within the owning ticket. Promote only an acceptance blocker with a concrete missing capability. Example candidates for a later backlog are C2PA signing, bulk historical prompt recovery, new catalogue chrome, or a public release.
- Each unresolved rights input has a status and fallback in the game migration. Existing rights and private delivery remain the release boundary while the record writer and integrations land.
