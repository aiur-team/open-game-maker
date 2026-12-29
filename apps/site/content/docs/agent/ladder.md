---
title: Fidelity ladder and labels
summary: How a request climbs from mock to build, and the labels that steer it.
section: Build a game
order: 6
kicker: Guide
---
## The ladder

A creator request climbs rungs on one ticket. Each rung ends in the creator's review; "needs changes" is another round on the same rung, and approval moves the ticket up and raises the agent's effort.

{{ladder}}

## phase:*

The current rung: `phase:mock`, `phase:prototype`, `phase:build` or `phase:polish`. `gm check` refuses a `phase:mock` change to game source, and a prototype or build PR without an approved earlier rung in the inventory.

## lane:*

- `lane:creative`: towns, settings, UI screens, HUD, menus, title and end screens, logos. Starts at `phase:mock`; game screens use code artboards, while scenes and moods can use image mocks.
- `lane:clone`: rebuilds and variations of an existing asset's style. No reinterpretation (`gm-sprite-forge`).

## area:* and role:*

{{roles}}

## Ticket state

Aiur owns the `agent:*` state labels: `todo`, `in-progress`, `ci-wait`, `human-review`, `rework`, `merging`, `done`. `complexity:1` to `complexity:5` routes the model size.
