---
name: gm-qa-multiplayer
description: Play and verify a real two-account multiplayer match, including crossed game state and a side-by-side recording.
---

# Multiplayer match QA

Run on the PC against a local app or the tailnet preview. Never open `weaver.makeopen.games`, `makeopen.games`, or any
`*.netlify.app` host. Provision the two fixed QA accounts' separate Playwright storage states outside the repository;
set `OGM_QA_MAKER_STORAGE_STATE` and `OGM_QA_PLAYER_STORAGE_STATE` to their paths, and set `OGM_QA_ACCOUNT_DOMAIN` to the
canonical fixed-account email domain (the hostname of the host's `OGM_APP_ORIGIN`; it is never opened). They are credentials: do not print,
commit, or attach them. The host's `ops/bin/ogm-qa-signin` can provision the maker and player states for the target
origin; transfer them securely to this PC. Do not create accounts.

```sh
gm qa multiplayer --origin <local-or-tailnet-origin> --game blobs \
  --journey skills/gm-qa-multiplayer/journeys/blobs.mjs --out shots/qa
```

In a game checkout, run `gm skills sync` and use `.claude/skills/gm-qa-multiplayer/journeys/blobs.mjs` instead.
The role table updates generated game-daemon configuration; the Executor refreshes existing daemon configs.

Each run creates a private directory with `report.json`, two player stills, and `match.mp4`. A pass requires the fixed
maker and player accounts, one shared room, both ready, a matching attack observed in both clients, both match-end
screens, no browser console errors, and a side-by-side recording. A missing observation or ffmpeg is a failure. Review
the stills and clip; one PC does not prove a physical phone, WAN latency, or sound.

Run only trusted game journeys: they execute as Node code and must obey the same host restriction. A game journey is
an ES module exporting `install(context)` and `play([hostPage, playerPage])`. Install observers
before navigation, drive real inputs in `play`, and return `{ attacks: [a, b], ended: [true, true] }`. Each matching
attack observation has `{ id, from, to }`: the same event or state message must be observed in each browser, with
different sender and recipient seats. Do not return a pass for an arbitrary screen change. The Blobs journey observes
its actual `net.state` bridge messages and reads incoming or landed garbage from the published seat snapshot; it does not
change game state or require test hooks.

## Other skills and tools
Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm qa multiplayer`.
