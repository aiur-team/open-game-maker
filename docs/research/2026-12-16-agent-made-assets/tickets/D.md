# Carry image mock provenance into selected game assets

Core · P2 · Complexity 3 · Broker and image adoption

## Outcome

A selected logo, background or other image mock retains its actual generation receipt on game adoption. Review output keeps working and unselected outputs remain in the review path.

## Implementation

- Extend `services/mock-broker/mock_broker.py` metadata passthrough and fixture coverage, following the existing sidecar and report. Make the executor adapter emit the same versioned receipt at completion. Record actual tool/model or a typed absence, eligible source-card references and output digest. Check the actual processing route against the source grant before sending any bytes. Preserve the scoped broker-mock reference exception from `skills/gm-sprite-forge/references/review-lane.md`. Use an opaque report reference for prompts and scrub private details in projected metadata.
- Wire `skills/gm-image-mock` and the logo/adoption flow to preserve the receipt through selection, copy and re-encoding. Follow the existing `aiGenerated` and `source` metadata transport in `apps/web/src/routes/new/new-game-logo.ts` and the creation API's selected-logo adoption in `services/api/src/new-game/logo-broker.ts`, `logos.ts` and `context.ts`. Include the originating output digest when a selected artefact is transformed. No new app chrome.

## Worked example and acceptance

In the broker fixture, a style-guided mock records an allowed reference, output digest and `ai_generated: true`. Selecting a re-encoded variant produces a new digest linked to the selected candidate. The game lock keeps the reference check and the AI flag. An unselected mock stays in the review storage. A denied style/vision input, local-only input on an unapproved route, mismatched selection or missing rights evidence cannot become a cleared game asset. API/fixture snapshots contain metadata and opaque references, and do not disclose prompt text or local storage paths.
