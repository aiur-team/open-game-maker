# Catalogue approved agent-made assets for reuse

Core · P2 · Complexity 3 · Catalogue, promotion and end-to-end proof

## Outcome

Another game can find and adopt a verified reusable asset through a card, preserving restrictions, credits and AI metadata. Deliver the end-to-end acceptance proof after the producer seams and game migrations land.

## Implementation

- Own card projection in `packages/asset-cards/src` and `services/api/src/catalog`. Extend the existing generated library promotion in `packages/gm-cli/src/commands/sprite-forge/promote.ts` and the lookup/use path in `commands/assets/use.ts`. Consume the shared provenance and rights results. Keep existing card/lock fields and AI filtering intact. Provide the AI flag in existing catalogue metadata and any approved detail semantics, respecting the creator's current prefs. Keep prompts and review-only fields out of catalogue payloads.
- Project only approved output revisions with usable raw-file rights for the intended reuse and authorised preview visibility. Keep the card, output hash, recipe and effective rights in sync. Assess lookup and media access against the existing audience boundary. Re-register a reused asset by source ID and SHA in its second game. Add promotion and use directions to the asset workflow reference.

## Worked example and acceptance

A verified and approved original portrait is promoted, displays its metadata in the private catalogue, and is registered into a second game with the initial card SHA and AI flag. A derivative allowed only as an embedded game resource cannot be retrieved as a raw reusable asset. A stale revision or revoked source fails promotion or reuse. Tests show neither public routes nor serialized cards leak private paths or raw prompts. Run the catalogue and asset use suites, exercise each producer receipt through the common gate with local fixtures, and validate one eligible migrated game asset end to end without deploying.
