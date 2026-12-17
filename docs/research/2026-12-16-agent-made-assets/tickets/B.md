# Verify agent-made asset provenance at commit and publish

Core · P1 · Complexity 3 · CLI, commit and release integration

## Outcome

Use the receipt and #3103 inventory to reject unverified ownership or source-rights claims through the normal check, commit and publish entry points. Preserve the two named compatibility CI exceptions in `packages/gm-cli/src/legacy-publish-rights.ts` until their migrations land. The exceptions cover rights-only findings in check reports. Real publish and the hosted gate continue to refuse unresolved rights.

## Implementation

- Own `packages/asset-cards/src/verified-sources.ts` and the derivative evaluation path added by [#3192](https://github.com/its-everdred/open-game-maker/pull/3192). Resolve source pins through the verified source index, including other registered game or blob assets, and check each operation against the relevant current grant. Read the trusted evidence via the existing rights boundary. Bind any original-asset or blob grant to the game, output SHA, canonical record digest, operation and actual audience. A submitted empty sources array, existing blob SHA or licence declaration alone cannot clear rights. Use bounded reads and detect missing nodes, stale source SHAs and cycles. Replace the 3D-render skip only where the complete recipe/card lineage is verified.
- Wire the shared result to `packages/gm-cli/src/commands/check/assets.ts`, #3192's `publish-inventory.ts` and the `services/commit` boundary. Keep the project's existing audience resolver. Surface paths, exact failures and recovery actions. Enforce the same rules for catalogue reuse or export when those operations are requested. Add the migration/diagnostics steps to the asset CLI reference.
- Start after the receipt contract and use the merged verifier and inventory entry points from [#3103](https://github.com/its-everdred/open-game-maker/issues/3103).

## Worked example and acceptance

A sprite composed of an input with private in-game rights and a credit-required input passes private embedding if both can be modified and used there. It retains both restrictions and fails a public export. A reference-only ingredient must pass its actual style-reference/vision and processing-route checks, including the recorded scope of an approved broker exception. A no-derivatives input, unknown source, changed SHA, hidden indirect ingredient or cycle fails closed. A forged source-free receipt and a blob grant copied from another game also fail. A changed destination requires a grant covering the new scope. Legacy allowlisted games report rights-only failures in compatibility CI during migration. Publish and the hosted release gate refuse those same failures. An ordinary rights-cleared pack reference and a verified original MIT file pass on their existing paths.

Cover the verifier, synthetic CLI and commit-boundary fixtures, and #3192's Open Games compatibility test. Record the exact negative-test diagnostic for a mismatched digest.
