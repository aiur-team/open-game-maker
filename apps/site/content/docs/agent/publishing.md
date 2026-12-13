---
title: Publishing
summary: From a merged change to a build players can open.
section: Build a game
order: 8
kicker: Guide
pair: play
---
## Preview

`gm preview [--ticket <number>] [--branch <id>]` builds the workspace for the creator's review without touching the live release. The verdict returns to the ticket.

## Publish

`gm publish <slug>` builds a registered game at its repository's main, or `--sha <ref>`, and publishes it. It runs on the host, by the operator; `--dry-run` shows the registered game's facts without building.

## What ships

- Only assets whose rights allow `in-game` and whose audience fits the build.
- `CREDITS.md` with every required attribution.
- No inspiration images, source maps or raw asset files.

## Releases

Every publish is a release. Creators can preview design changes on an editable copy. Map maker saves update a scene shared by the whole game. Agent jobs build from the main version.

## Handheld export

Planned: handheld export is research, not a shipped publishing target. The proposed first target is a single game on a handheld device; broader device support comes later. Continue to apply asset rights checks to any future export.
