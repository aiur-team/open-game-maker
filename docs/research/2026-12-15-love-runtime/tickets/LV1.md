# LV1 — Decide: external games keep upstream asset bytes in their repo

**Kind:** implementation · **Complexity:** 1 · **Estimate:** 0.5 agent-days · **Lane:** assets
**Depends on:** none · **Serializes with:** none · **Gates:** Kevin decision recorded (taken 2026-12-15 in the spike) · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

D-ASSETS-REFERENCE gains a recorded exception for external games: redistributable files that come from the upstream game stay in its repo, pinned by hash and listed as `vendored` lock entries with licence and provenance; files above the threshold go to the host blob store by hash.

## Scope

Add a dated amendment under D-ASSETS-REFERENCE in `docs/plans/ogm-v1-build/decisions.md` quoting Kevin (2026-12-15: "Upstream bytes stay in repo"). Write `docs/reference/external-game-assets.md`: the three classes (a) upstream, redistributable, under threshold → vendored in repo; (b) heavy redistributable → host blob by hash at import (future fetch step, deferred); (c) private or proprietary → host blob (Loki) or player-owned data (`docs/reference/owned-game-data.md`). Threshold default: 25 MiB per file (existing `sizeRule`) and 64 MiB per game snapshot (OQ-3). Link it from `docs/reference/external-game-import.md`.

## Non-goals

No code. No change for native OGM games.

## Reuse target

`docs/plans/ogm-v1-build/decisions.md:76`; `packages/contracts/src/assets.ts` (the `vendored` source already exists); [asset-hosting](../prior-art/asset-hosting.md) for why GitHub is not hot-linked.

## Acceptance

- [ ] Amendment quotes Kevin with date and scope "external games only"
- [ ] Reference doc lists the three classes with an example each (the first LÖVE game, Loki, owned data)
- [ ] Threshold values stated with their source

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Docs lint | `pnpm lint` | passes |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV1.md` before implementation is released.
