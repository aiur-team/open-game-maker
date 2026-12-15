# LV2 — Vendored game-owned assets in game repos

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 2.5 agent-days · **Lane:** assets
**Depends on:** LV1 · **Serializes with:** LV10 · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

Any game repo (instance monorepo game, standalone or overlay) can record small game-owned files as `vendored` lock entries with provenance `generated` or `upstream`, the build uses them in place, and the commit boundary accepts edits to them when the lock entry is updated in the same change. Library pack assets are still refused as vendored.

## Scope

In `packages/game-repo-template/src/repo.ts:134` allow `source:"vendored"` when the entry carries `provenance:{kind:"generated"|"upstream", path, sha256}`; keep refusing `library` entries and vendored entries without provenance. For `generated`, the game owns the rights; for `upstream`, require `rights.redistribution:"free"` or a private game. Extend `AssetsLockSchema` in `packages/contracts/src/assets.ts` with the optional `provenance` field, and make `gm build assets` (`packages/gm-cli/src/commands/build/assets.ts`) take vendored bytes from the repo path. Refuse a `vendored` entry whose sha256 matches a library asset (library assets are referenced, not copied). In `services/commit/src/boundary/rules/vendored.ts` accept a changed binary over 32 KiB when the same change updates its vendored entry's sha256. Enforce the LV1 snapshot threshold in the template check.

## Non-goals

No fetch of heavy assets at import (deferred). No change to blob handling.

## Reuse target

`vendoredRule` and `sizeRule` in `services/commit/src/boundary/rules/`; existing `LOCK_FIELDS`/`RIGHTS_FIELDS` checks in `repo.ts`.

## Acceptance

- [ ] Template renders with vendored `generated` and `upstream` entries and still refuses a vendored entry without provenance
- [ ] A vendored copy of a library asset is refused
- [ ] A native open-games game can commit a small generated sprite sheet as vendored and build
- [ ] Boundary accepts an edited 1.6 MB OGG with a matching lock update and refuses it without one
- [ ] Snapshot over the threshold is refused with a message naming the blob path

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Vendored upstream entry | lock with `{source:"vendored", provenance:{kind:"upstream", path:"game/town.ogg", sha256}}` | template renders |
| Missing provenance | same entry without `provenance` | throws `records licensed assets as blob references` |
| Generated sheet | open-games game adds a 300 KB generated PNG + vendored entry `provenance.kind:"generated"` | build uses it; boundary accepts |
| Library copy | vendored entry whose sha256 is a library pack file | refused: reference the library asset |
| Boundary edit | PR changes `game/logo.png` + lock sha | accepted |
| Boundary edit, no lock | PR changes `game/logo.png` only | refused by `vendored` |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV2.md` before implementation is released.
