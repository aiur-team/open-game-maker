# LV2 — Vendored upstream assets in standalone repos

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.5 agent-days · **Lane:** assets
**Depends on:** LV1 · **Serializes with:** LV10 · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

A standalone or overlay game repo can record upstream files as `vendored` lock entries, and the commit boundary accepts edits to those files when the lock entry is updated in the same change.

## Scope

In `packages/game-repo-template/src/repo.ts:134` allow `source:"vendored"` when the entry carries `provenance:{kind:"upstream", path, sha256}` and `rights.redistribution:"free"`; keep refusing other non-blob sources. Extend `AssetsLockSchema` in `packages/contracts/src/assets.ts` with the optional `provenance` field. In `services/commit/src/boundary/rules/vendored.ts` accept a changed binary over 32 KiB when the same change updates its vendored entry's sha256. Enforce the LV1 snapshot threshold in the template check.

## Non-goals

No fetch of heavy assets at import (deferred). No change to blob handling.

## Reuse target

`vendoredRule` and `sizeRule` in `services/commit/src/boundary/rules/`; existing `LOCK_FIELDS`/`RIGHTS_FIELDS` checks in `repo.ts`.

## Acceptance

- [ ] Template renders with a vendored upstream entry and still refuses a vendored entry without provenance
- [ ] Boundary accepts an edited 1.6 MB OGG with a matching lock update and refuses it without one
- [ ] Snapshot over the threshold is refused with a message naming the blob path

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Vendored upstream entry | lock with `{source:"vendored", provenance:{kind:"upstream", path:"game/town.ogg", sha256}}` | template renders |
| Missing provenance | same entry without `provenance` | throws `records licensed assets as blob references` |
| Boundary edit | PR changes `game/logo.png` + lock sha | accepted |
| Boundary edit, no lock | PR changes `game/logo.png` only | refused by `vendored` |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV2.md` before implementation is released.
