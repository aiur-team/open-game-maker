# Remove the Blobs and RestoreBound asset rights exceptions

Core · P1 · Complexity 2 · Release checks and real-game regression

## Outcome

Both migrated games pass the same asset intake and rights boundary as other games. This is the core exit gate for Open Games #1961.

## Implementation and acceptance

- After both game migrations ship, own the two named report-only cases and associated fixtures that land for #3103. Remove those cases wherever the merged precursor implements them, in policy or compatibility coverage. Move their reported failures into ordinary enforcement. Keep the existing audience policy and all unrelated rights and size checks.
- Run `packages/gm-cli/test/publish-open-games.test.ts` against a single merged Open Games revision containing both migrations, with host library verification and the exception removed. Record the per-game `gm check` and publish preflight outputs. Confirm that a fixture mutated with an unregistered or unresolved derivative fails the new path. Neither game has a grandfathered or warning-only result.
- Record the tested Open Games SHA and verification on #1961 so the Executor can close the umbrella once both game migrations and the core removal are merged.
