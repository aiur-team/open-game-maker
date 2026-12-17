# Approved-state check in Open-Games CI

Install after rebuilding the stack CLI with `gm check approved-state`, while the game merge and batch jobs are idle.
From a copy of the executor directory, run `patch --fuzz=0 -p0 < og-approved-state.patch` and check the patched
`og-local-ci.sh` with `bash -n` and `shellcheck -S error`. Install it with the patched `og-affected-games.ts` in the
executor directory. The selector includes changes to root-level game inventories in the build selection.
Open-Games CI passes the main SHA and checks the fresh game build. The stack CLI needs WebKit for approved screens,
the existing `OGM_BLOB_ROOT` for frozen evidence, and GitHub read access to verify newly added creator records.

A check failure blocks a game PR. Legacy games without locks need no additional capture. From a game workspace, use
`gm check approved-state --screen <screen> --out <private-scratch>` to reproduce the comparison and obtain its sheet.
When restoring media backed by a Git source, use the saved head and the source path. For a blob-backed original, restore
the saved SHA-256 from the private blob store, and verify its hash before staging it in the game.
