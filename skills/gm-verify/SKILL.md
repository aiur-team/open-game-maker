---
name: gm-verify
description: Use before showing a creator any visual game change. Run deterministic gates, look at the evidence, and report the binary checklist.
---

# Verify a game

Read and follow `verification-gates.md` in this directory before verification: it holds the shipping gates, look and
capture commands, matching loop, binary checklist, and failure handling. Read `close-the-gap.md` when matching a target.
Never report a visual result you have not looked at. Logs and numeric scores do not prove a frame looks right.
A comparison sheet or computed-style assertion alone is not a visual check.
For every environment, apply the [setting visual gate](setting-checklist.md); report pass, fail or unchecked with evidence.
For UI work, `gm-design-implement` records the exported source and review status; verify the implementation
against that design as well as the applicable gates.

## Shipping gates

Run `gm check` and `gm test` as specified in `verification-gates.md`, then capture and inspect the stills and make
the sheet with `gm shot --sheet shots/`. Bind local servers to `127.0.0.1`. Report iPhone Safari and sound as
unchecked unless they were actually checked.

- Run the game's whole test suite before marking ready, never a selection. A core pull request names its selection
  instead (AGENTS.md).
- Test controls, camera, editor operations, save and resume, migration, publish and failure behaviour, not just boot
  (spec v0.4).
- A change players touch on a phone, and any text box, passes `gm-qa-mobile` (a real Android phone and its keyboard) first.
- AI screenshot judging is advisory, except narrowly validated binary failures such as a blank screen or unreadable
  text (spec v0.4).
- A change to a gate or tool (`gm look check`, `gm check`, the SDK, capture) is run against a real published game's dist and
  degrades gracefully when its input is missing.
- Merged is not shipped: a creator-facing change is done when it runs on prod and its flow passes a scripted prod check
  or the creator's phone (Kevin, 2026-11-28; the real path is gm-qa's). The scripted "prod" check runs on the tailnet
  preview (web.env `OGM_WEB_PREVIEW_ORIGIN`, pre-prod staging), every other check on a local build; never on
  weaver.makeopen.games, makeopen.games or *.netlify.app (Kevin 2026-12-14; `qaAppOrigin` refuses them).
- Look at busy frames in greyscale too, and at the lowest and the highest quality tier: player, danger and pickup still stand
  apart (idea from `visual-readability` in ndragun92/gamedev-craft, MIT).

## Shell input

Use `gm look shell --dist <dist> --out <shots> --scenario <name> --input 'key:ArrowLeft,wait:200,key:Space,wait:600' --mp4` to capture gameplay after input. Steps run once per viewport after the game is ready and any `--tap` menu journey. `tap:<x>:<y>` uses game-frame CSS coordinates; `wait:<ms>` waits in milliseconds. The play still (or ingame still after a menu journey) shows the resulting state, and the MP4 includes the sequence.

## Progress stills

When `OGM_STILLS_DIR` is set, save a still there after each visible step, with its real capture time and the lane it
shows. The creator sees them in the task's window, newest first. Save only pictures of this ticket's own work,
never a secret or another game. The files and the save command are in
[worker-stills.md](https://github.com/its-everdred/open-game-maker/blob/main/docs/ops/worker-stills.md). These are not a review round.

## Verify

Copy and answer every line of the binary visual checklist in `verification-gates.md` from the inspected sheet.

## Match a reference

Before building, open every reference separately at native size and inspect a 3–4× crop of every control's edge;
a comparison sheet does not replace this. Write a feature inventory in the workpad for each reference: top, shoulders,
sides and bottom of the rim; fill against the background; gradient stops; inner glow width; outer hairline; shadow;
blur; selected state; and icon size and weight. Sample pixel colours and luminance for each amplitude and record the
values alongside the observations. For a misdescribed visual detail, the measured image wins over the ticket text;
record the conflict. Preserve explicitly requested changes and functional requirements.

Build and render at the reference scale, then inspect the same crops and mark every inventory item pass or fail.
Fix each failure and repeat. Post the measured inventory and item-by-item results with the review round. Never ship a
noticed gap as a limitation without a card asking Kevin. Run `gm look profile` on measured circle and capsule control
boxes as well as the score and judge steps in `verification-gates.md`; report other shapes unchecked by the profile.
Numeric checks supplement looking, not replace it.
For circle or capsule controls being matched, declare each control in `design/look-profiles.json` so `gm look check`
gates the current sheet. A missing declaration is unchecked, never a profile pass.

Posting a round for the creator (`gm review post`, playable rounds, the prototype review) is `gm-design-review`;
the gates in `verification-gates.md` still run before shipping.
Use phone-safe H.264 for MP4s: `-profile:v main -level:v 4.1 -r <fps>`.
For a black, flat or incorrect model, read `vendor/gamedev/threejs-materials-lighting/SKILL.md`.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check`, `gm look check`, `gm look profile`, `gm review`, `gm shot`, `gm test`.
