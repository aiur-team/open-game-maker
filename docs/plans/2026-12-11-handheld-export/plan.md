---
title: Handheld export (MVP - Kevin plays Blobs VS Blocks on his Miyoo Mini Flip; other games, Steam Deck and retro handhelds later)
type: feat
date: 2026-12-11
origin: Kevin's request of 2026-12-11 (quoted in requirements.md); MVP changed the same day - "blobs on flip is my MVP" (decision D19)
artifact_contract: ce-unified-plan/v1
product_contract_source: research-spike (brainstorm decided headless; requirements.md)
execution: code
---

# Handheld export: plan

ce-plan output for the research spike, written headless (scheduled run, Kevin away). The human-readable design is
[architecture.md](architecture.md); this file is the execution contract that points into it.

## Goal Capsule

- **Objective (D19):** Kevin plays Blobs VS Blocks on his Miyoo Mini Flip — solo Endless and Versus-CPU — installed
  once from the app's zip, updated with at most one "Update all" press over Wi-Fi, on the Flip's buttons, and his
  score syncs back to the Blobs tile in OGM. Online play, other games and other devices are later.
- **Means:** native OGM Player (C + QuickJS-ng + software Canvas2D subset) packaged as `App/OGM/`; `.ogmpak` builds at
  publish; pairing by claim token; library/update and sync APIs; device input profiles in `@gm/host`; a six-layer
  device-free harness; for Blobs, a mini entry and Canvas2D-subset renderer over its unchanged rules and CPU, art
  baked from its own render, a CPU worker on the second core and native `structuredClone`
  ([blobs-flip.md](blobs-flip.md), [spike](research/blobs-flip-spike.md)). Decisions D1–D26 in
  [decisions.md](decisions.md).
- **Authority:** Kevin's request and preferences (`controller-layer`, `controller-icons`, `pixel-integer-scale`,
  `no-backwards-compat`, `owned-assets-private-use`) > this plan > ticket deep dives. The companion
  [portable game standard](portable-game-standard.md) owns game-side contracts.
- **Execution profile:** fleet workers in cloud containers; every ticket verifiable without hardware except HX-14 and the
  HX-40 sign-off (gate `kevin-hardware`). Kevin approves harness stills of the Flip build (HX-56, gate `kevin-review`)
  before the device run.
- **Stop conditions:** HX-14 shows Blobs' rules cannot hold a 60 Hz tick, or a level-1 CPU search on the worker core
  outlasts a piece's fall at level-1 gravity, on the Flip → stop E10 and raise to Kevin with the measurements and the
  D20 reserve (Node/V8) costed. HX-58 shows the Blobs renderer below 30 fps at 752×560 → switch to the 640×480 layout
  before raising. Kevin rejects Q1 → Blobs ships without music (D23); this does not stop the MVP.
- **Tail ownership:** the NUC Executor files tickets after Kevin reads the doc; discoveries follow the discovery policy
  in [build-order.md](build-order.md#discovery-policy).

## Product Contract

### Requirements

R1–R20 in [requirements.md](requirements.md), each labelled decided (Kevin), decided (preference) or proposed default.

### Flows

Export and first install, upgrade over Wi-Fi, scores back into OGM, Steam Deck (later): [architecture.md §3.4–3.7](architecture.md#34-flow-a--export-and-first-install-mvp).

### Acceptance examples

- Kevin taps Download → Miyoo Mini Flip on Blobs VS Blocks, unzips to the card, opens Apps → OGM → Blobs, and is on
  the title screen within 5 minutes; the Flip appears in Settings → Devices.
- On the Flip, Kevin plays solo Endless (Blocks, then Blobs) with the d-pad, A/B rotations, X hold and ↑ hard drop, and
  a Versus-CPU match at level 3 with the anime VS band, clash and fighter voices; no hitch when a piece spawns; Start
  pauses; closing the lid suspends and reopening resumes.
- A new Blobs build is published; at the next Player launch on Wi-Fi the library says "1 update", one press installs
  it, the old build stays as rollback.
- An Endless score of 4200 set offline appears on the Blobs tile in OGM after Wi-Fi returns; syncing twice says
  "Nothing new".
- Before any of that, Kevin approves a review card of Flip stills rendered by `ogmrt` beside the phone build.
- Later, not MVP: the SD-drop import, the web on-screen controls setting, other games, the Deck.

## Planning Contract

- Key technical decisions: [decisions.md](decisions.md) D1–D26, with rejected alternatives (D19–D26: the Blobs MVP).
- Technical design: [architecture.md §3](architecture.md#3-design); API: [§4](architecture.md#4-api).
- Assumptions (provisional): ≤ 48 MB peak per game and 30 fps on the Flip (Blobs at 752×560); the A7 runs QuickJS
  10–20× slower than the spike's Xeon (HX-14 measures); Wi-Fi usable from `launch.sh`
  on spruceOS; Chrome Flatpak still maps the Deck pad after the udev override.
- Sequencing: [build-order.md](build-order.md) waves; contracts first (HX-01, PGS-01), runtime, controller and Blobs
  lanes in parallel; the sync lane and the Flip input lane are tied on the critical path (8 tickets after the deep-dive merge).

## Implementation Units

Each HX ticket in [build-order.json](build-order.json) is one unit (U-ID = ticket id) with goal, owner files,
acceptance, test plan and dependencies; per-ticket research docs are in [tickets/](tickets/). Blobs tickets
(HX-50–HX-58) point to [blobs-flip.md](blobs-flip.md) as their deep dive. **Precedence:** deep dives written before
D19 (for example HX-11's and HX-40's use of the portable-2d template and House of Loki as subjects) yield to
build-order.json, decisions D19–D26 and blobs-flip.md where they disagree.

## Verification Contract

- Per ticket: the commands in its test plan, run in a cloud container.
- Lane gates: `pnpm --filter <pkg> test`; `gm verify profile mini` (PGS-09); `ctest` + `scripts/test-arm.sh` for
  `packages/handheld-runtime`; `scripts/perf-gate.mjs`; `gm export handheld validate`; `gm verify profile mini --runtime`
  parity (HX-39).
- PR rules: AGENTS.md `## Local tests`, `## Review`, `## Related work`.

## Definition of Done

- Global: HX-40 passes its scripted end-to-end run in a container, Kevin approved the HX-56 stills, and Kevin plays
  Blobs VS Blocks on his Flip through the on-device checklist; all 39 MVP HX tickets and 9 MVP PGS tickets closed;
  Blobs' size, memory and frame budgets measured and turned from warnings into gates (HX-58).
- Per unit: every acceptance box checked with evidence in the PR; no skipped tests; docs/skills updated where the ticket
  names them (game-dev direction lives in `skills/`).
