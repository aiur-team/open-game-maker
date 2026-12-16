# Capture Sprite Forge and pack variant provenance

Core · P2 · Complexity 3 · Sprite pipelines and pack cards

## Outcome

New Sprite Forge, generate2dsprite and pack-variant outputs carry receipt evidence and a selected final asset can be passed to the shared intake writer without retyping its lineage.

## Implementation

- Own Sprite Forge normalization in `packages/gm-cli/src/commands/sprite-forge/` and `skills/gm-sprite-forge/references/generated-library.md`. Follow the existing recipe's source-asset, render-model and reference fields. Add safe translation at the generate2dsprite handoff in `skills/gm-design-pixel-sprite`. Capture output hashes after pixel finish and tie them to the preceding selection and receipt.
- Own variant evidence capture at `packages/gm-cli/src/commands/assets/variant.ts` and `skills/gm-asset-variants`. Include the exact reference or component cards and their roles before generation. Preserve a verified pack variant's rights, attribution and AI flag. Keep older promoted entries readable. Leave catalogue projection to the promotion ticket.
- Reuse the receipt types and registration writer. Use synthetic inputs in tests, with no paid generation.

## Worked example and acceptance

A fixture recolours one source sprite, then produces a cropped frame and a contact sheet. The frame has its own output SHA, the source card/hash and a recolour action. A prototype art guide used solely for style retains a reference role and downstream inputs used as pixels remain contributing. An old recipe lacking its required source pin survives as review evidence and cannot clear the gate. The creative-lane tool declines an input that lacks the required style or vision grant before handing it to a provider. An otherwise eligible local-only input is refused on an unapproved remote route. Preserve the scoped broker-mock reference exception while retaining restrictions on the resulting asset.
