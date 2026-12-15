# LV1 — Record the narrowed asset rule: small game-owned assets may live in the game repo

**Kind:** implementation · **Complexity:** 1 · **Estimate:** 1.0 agent-days · **Lane:** assets
**Depends on:** none · **Serializes with:** none · **Gates:** Kevin decision recorded (taken 2026-12-15 in the spike) · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

D-ASSETS-REFERENCE is narrowed to its original purpose: the instance asset library (licensed packs, several terabytes) stays on the host and game repos only reference it. **Game-owned** assets that are small and compact may live in the game's own repo: files the game or its agents generate, and files an external game's upstream ships. They are pinned by hash and listed as `vendored` lock entries with licence and provenance. Heavy assets go to the host blob store.

## Scope

- Add a dated amendment under D-ASSETS-REFERENCE in `docs/plans/ogm-v1-build/decisions.md` quoting Kevin (2026-12-15): "If a game is able to generate its own assets and they are small and compact enough that it makes more sense to keep it in GitHub, that's totally fine. The only reason why I had this guardrail initially was because I had several terabytes worth of game assets that I wanted accessible to Open Game Maker, that I just wanted to live on a computer and not ship in the repo." Keep the original decision's reason (the asset library lives on a computer, not in repos) and state the new boundary.
- Add the preference `preferences/game-owned-assets-in-repo.json` (topic `game-repo-asset-bytes`, scope `all`, review-only check) and run `gm prefs sync`.
- Write `docs/reference/game-assets-in-repo.md`: (a) game-owned, small → `vendored` in the repo (generated or upstream provenance); (b) library pack assets → `library` reference, never copied; (c) heavy game-owned → host blob by hash; (d) private or proprietary → host blob (Loki) or player-owned data (`docs/reference/owned-game-data.md`). Threshold default: 25 MiB per file (existing `sizeRule`) and 64 MiB of vendored bytes per game (OQ-3).
- Update the wording that repeats the old rule: open-games `README.md` ("games commit `assets.lock.json` references instead of binary asset files"), the standalone template's `AGENTS.md:19` ("blob references only"), `gm-assets`/`gm-core` skill text if it states it.

## Non-goals

No code (LV2 owns the template, contract and boundary changes). Library pack assets stay out of repos.

## Reuse target

`docs/plans/ogm-v1-build/decisions.md:76`; `packages/contracts/src/assets.ts` (the `vendored` source already exists); [asset-hosting](../prior-art/asset-hosting.md) for why GitHub is not hot-linked.

## Acceptance

- [ ] Amendment quotes Kevin with date; scope is every game; library assets explicitly stay on the host
- [ ] Reference doc lists the four classes with an example each (a generated sprite sheet, the first LÖVE game, a library pack, Loki)
- [ ] Preference entry passes `gm prefs check`
- [ ] Threshold values stated with their source

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Docs lint | `pnpm lint` | passes |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV1.md` before implementation is released.
