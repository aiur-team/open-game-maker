---
name: gm-verify
description: Use before showing a creator any visual game change. Run deterministic gates, look at the evidence, and report the binary checklist.
---

# Verify a game

Never report a visual result you have not looked at. Logs, scores, a comparison sheet or a passing command do not prove
that a frame looks right.

## Shipping gates

Run them in the order of [verification-gates.md](verification-gates.md), which holds each command's details: `gm check`,
`gm test`, no console errors, the stills and their sheet (`gm shot --sheet shots/`), `gm look check`, `gm qa playtest`,
and `gm verify scene` for a map. Then open what the change needs:

| When | Open |
| --- | --- |
| a target image exists | [close-the-gap.md](close-the-gap.md) (inventory), then [dream-loop.md](dream-loop.md) (scores) |
| the change is playable | `gm-playtest` |
| the build is hosted, or a journey is needed | `gm-qa` |
| players touch it on a phone, or it has a text box | [a real Android phone](../gm-qa/references/android.md), always before it is done |
| a 3D asset | [its reference check](../gm-3d/references/reference-qa.md); for a black, flat or wrong model `vendor/gamedev/threejs-materials-lighting/SKILL.md` |
| a map, room or other environment | [setting-checklist.md](setting-checklist.md) |
| sound | `gm-audio`, [verify and review](../gm-audio/references/verify-and-review.md) |
| frame rate | `gm-performance` |
| UI built from an exported design | `gm-design-implement` |

- Run the game's whole test suite before marking ready, never a selection. A core pull request names its selection
  instead (AGENTS.md).
- Test controls, camera, editor operations, save and resume, migration, publish and failure behaviour, not just boot
  (spec v0.4).
- AI screenshot judging is advisory, except narrowly validated binary failures such as a blank screen or unreadable
  text (spec v0.4).
- A change to a gate or tool (`gm look check`, `gm check`, the SDK, capture) is run against a real published game's dist
  and degrades gracefully when its input is missing.
- Merged is not shipped: a creator-facing change is done when it runs on prod and its flow passes a scripted check in
  the preview app or on the creator's phone (Kevin, 2026-11-28). Which app, and how: [real-path](../gm-qa/references/real-path.md).
- Bind local servers to `127.0.0.1`.
- iPhone Safari and sound are unchecked until a real phone or the creator checked them. Say so in every report.
- MP4s for the creator are phone-safe H.264: `-profile:v main -level:v 4.1 -r <fps>`, `-pix_fmt yuv420p`,
  `-movflags +faststart`.
- Look at busy frames in greyscale too, and at the lowest and the highest quality tier: player, danger and pickup still stand
  apart (idea from `visual-readability` in ndragun92/gamedev-craft, MIT).

Posting a round for the creator (`gm review post`, playable rounds, the prototype review) is `gm-design-review`. The
gates still run before shipping.

## Verify

Copy and answer every line of the binary visual checklist in `verification-gates.md` from the inspected sheet.

## Progress stills

When `OGM_STILLS_DIR` is set, save a still there after each visible step of this ticket's own work, with its real
capture time and lane; never a secret or another game. How:
[worker-stills.md](https://github.com/its-everdred/open-game-maker/blob/main/docs/ops/worker-stills.md). These are not a review round.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
