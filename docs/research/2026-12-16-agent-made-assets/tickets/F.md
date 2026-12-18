# Migrate Blobs VS Blocks asset provenance

Open Games · P1 · Complexity 3 · One-game assets, evidence and smoke

## Outcome

Complete the Blobs VS Blocks half of #1961 using the shared registration and inventory flow. Preserve approved game visuals and sound where the evidence supports continued use.

## Implementation

- Own only `games/blobs/`. Begin from `assets.lock.json`, the game-relative [Blobs inventory](../blobs.md), checked-in generator/credits records, existing recipe/card references and available release receipts. Obtain SHA matches for blobs and tracked assets. For each candidate classify unchanged pack copy, agent-made original, derivative/composition or excluded development artefact.
- Recover exact sources for mixed pack and sprite dependencies, and record transitive references to other game-local assets. Preserve provider/model and AI flags for voice and images where supported. Use the shared writer and commit the #3103 inventory and credits. For missing evidence consult the source card or receipts. Substitute rights-cleared inputs or remove unreachable unresolved bytes from the release set. Bring an asset-specific rights question to Kevin only when a necessary asset has no suitable cleared replacement.
- Keep the game's legacy exception in place until the independent core removal ticket.

## Worked example and acceptance

A voice row with a hash-matched generation receipt imports the provider and model without exposing the original prompt. A mixed-source output keeps its source rights. No current release asset has an unresolved rights finding when the report-only exception is disabled in validation. Run the normal build, `gm check`, the core Open Games publish-compatibility test against the candidate commit, and the local Play smoke with `Play>Endless>Blobs>Play>Play` from the game manifest and trigger voice and SFX. No public publish is needed.
