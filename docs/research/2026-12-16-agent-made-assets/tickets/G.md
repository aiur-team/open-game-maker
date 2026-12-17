# Migrate RestoreBound asset provenance

Open Games · P1 · Complexity 3 · One-game assets, evidence and smoke

## Outcome

Complete the RestoreBound half of #1961 using the shared registration and inventory flow. Carry imported-family, agent redraw and LimeZu lineage separately.

## Implementation

- Own only `games/restorebound/`. Start from `assets.lock.json`, the [RestoreBound inventory](../restorebound.md), character art provenance, imported-game receipts and pack derivative recipes. Register and hash the shipped outputs and commit the #3103 inventory and credits. Map derivative source IDs to usable pack cards. Separate byte copies, generated redraws, composed UI art and authored runtime audio. Keep restricted and review-only media in the proper existing locations.
- Recover explicit permission for inherited media that lacks a grant for the operation requested, or replace it with cleared content. Do not use the default to relicense inherited family art/audio. Keep the game's legacy exception in place until the independent core removal ticket.

## Worked example and acceptance

A recoloured LimeZu sprite keeps its exact source card, private build and local processing restrictions, and notice. A redraw of imported character art preserves its AI status, origin and established inherited rights. No current release asset has an unresolved rights finding when the report-only exception is disabled in validation. Run the normal build, `gm check`, the core Open Games publish-compatibility test against the candidate commit, and the local Play smoke for `first-room` and `mash-battle` with character art and audio. No public publish is needed.
