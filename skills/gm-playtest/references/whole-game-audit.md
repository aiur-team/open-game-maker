# Audit a whole game

Load when somebody asks "how good is this game?" or "what should we fix next?". It reads and plays; it changes nothing
unless the ticket asks for fixes. One round of one change is the pass in [SKILL.md](../SKILL.md); making a game more satisfying with
prototypes is `gm-improve-game`.

## Before you play

Write down the build, the device and the input, who the game is for, what it promises in one sentence, and how much you
will play. What you leave out goes into the report.

## Play first, read later

Play from a clean start as a new player to the end of the first session, before opening the code. Then come back with a
save, lose on purpose, pause, reload, turn the phone, change the settings. Then read the code where the play raised a question.

Mark each statement:

- **seen**: happened in this build, with a clip, a still or a trace;
- **concluded**: follows from the code or from something seen; say from what;
- **not tested**: say why.

A still can't prove timing, input delay or sound. A bot can't prove that something is fun or clear.

## Areas

| Area | Measure with |
|---|---|
| first minute, teaching, difficulty, rewards, saves, getting stuck | `gm-progression` |
| controls, hits, camera | `gm-game-feel`, `gm-input` |
| fights | `gm-combat` |
| levels, finding the way | `gm-level-design` |
| screens, text, access | `gm-ui-hud` |
| sound | `gm-audio` |
| frame rate, loading | `gm-performance` |
| rooms | `gm-multiplayer-ready`, `gm-qa` |

Each area gets one line: good, has findings, or not tested. An area without a line looks like a good one.

## Findings

Rank by what it does to the player, not by how easy it is to fix:

- **blocker**: can't start, go on, finish or keep progress;
- **high**: most players lose, leave or misunderstand because of it;
- **medium**: makes it worse, there is a way around it;
- **polish**: noticed only when looking for it.

Each finding: what the player notices, how often, the proof, the steps to see it again, the smallest change that
fixes it, and how to tell that it is fixed. Ten findings with proof beat forty without.

## The report

1. Verdict in two sentences, and what was not covered.
2. The areas.
3. The findings, ranked.
4. What to do in which order, and the one next step.

In a second audit play the old steps again and mark each old finding fixed, partly fixed, unchanged or not checked before
adding new ones.

Source: structure after `audit` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
[licence](../../gm-core/references/licenses/gamedev-craft.txt)), rewritten.
