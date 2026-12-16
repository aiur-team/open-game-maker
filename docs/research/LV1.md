# LV1: game-owned asset policy

The [LV1 ticket](2026-12-15-love-runtime/tickets/LV1.md) records Kevin's 2026-12-15 amendment for all games. The instance library stays on the host; small game-owned assets may live in a game repo when their rights allow it. Heavy or restricted files remain in the host blob store or, for player-owned data, on the player's device.

## Evidence checked against main

At pickup, main was `38b7aac60b25d75cad64a41eb0182522b7af7a31`.

- [D-ASSETS-REFERENCE](../plans/ogm-v1-build/decisions.md#d-assets-reference--game-repos-reference-the-instance-asset-library-kevin-2026-11-02-0805) stated the original blanket rule. The [research requirements](2026-12-15-love-runtime/requirements.md) record the amendment and propose a 25 MiB per-file and 64 MiB per-game snapshot default (OQ-3).
- The [commit size rule](../../services/commit/src/boundary/rules/size.ts) enforces 25 MiB per file; the 64 MiB snapshot budget is not implemented.
- The [standalone renderer](../../packages/game-repo-template/src/repo.ts) accepts only blob entries. The [instance ignore template](../../packages/game-repo-template/templates/instance/gitignore) now permits game-owned files in `assets/` and `art/` while keeping generated host-library outputs out of commits. The [LV2 contract](2026-12-15-love-runtime/tickets/LV2.md), tracked by #3103, covers vendored-entry boundary, build and standalone template support.
- The [preference](../../preferences/game-owned-assets-in-repo.json) was added in #3114. Its generated copies are unchanged; the boundary's refusal guidance is updated without changing its acceptance rules.

The policy reference distinguishes approved intent from current tooling. At pickup, the `gm-core` skill update was held for #3178 and needed reconciliation after that PR landed.
