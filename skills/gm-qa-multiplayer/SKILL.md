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
  --journey skills/gm-qa-multiplayer/journeys/blobs-menu.mjs --rematch --reload --out shots/qa
```

In a game checkout, run `gm skills sync` and use `.claude/skills/gm-qa-multiplayer/journeys/` instead.
The role table updates generated game-daemon configuration; the Executor refreshes existing daemon configs.

- `--rematch` plays a second match in the same room, for the other side to win.
- `--reload` reloads the second player's page during the last match and compares the board they come back to.
- Each run sends one invite, and an account may send 10 a day. Prefer one run with both options to three runs.

Blobs VS Blocks has two journeys. `blobs-menu.mjs` seats both players through the game's own Online menu, types the
room's code and plays Blobs. `blobs.mjs` uses the app's Invite and link, where the game deals every player Blocks. In
both, two bots play with real keys until garbage has landed on both boards, then one fades so that the host wins the
first match and the guest the next.

Each run creates a private directory with `report.json` and, for each match, both players' last stills, a side-by-side
clip (`match.mp4`, then `rematch.mp4`) and each player's own phone screen (`player-1.webm`, 780x1688 at 60 fps). Only a
match's own play is recorded, never a lobby or an invite, and a match that fails keeps no clips. A pass requires the fixed
maker and player accounts, one shared room, both ready, Start on its first press, garbage on both boards that both
clients saw, the same rounds and winner on both end screens, no board that went back to an older copy, no browser console
errors, and the recordings. The report also gives the build, each browser's median frame rate, this machine's load and
how many shared checksums differed. Under about 50 fps it says little about timing. Review the stills and clips; one PC
does not prove a physical phone, WAN latency, or sound.

## Players on another machine

**Up to four players, each machine with its own accounts.** Start the joining machine first. It waits for the room's code
in a private file, opens one browser per account, joins, readies up, plays its own bots and writes its own report:

```sh
gm qa multiplayer --origin <tailnet-origin> --game blobs --journey skills/gm-qa-multiplayer/journeys/blobs-menu.mjs \
  --join --roles admin,qa --players 4 --room-file ~/.config/ogm/qa/room-code --out shots/qa
```

Then start the host with `--players 4 --room-file <file>`. It writes the code of its new room to that file; copy it to the
joining machine's file at once, over SSH. The code lets its holder into the room, so the joining machine deletes the file
once it has read it. Set `OGM_QA_<ROLE>_STORAGE_STATE` for each role and never copy a sign-in between machines. The match
passed only if both reports pass and give the same results. A joining machine records at 390x844, because every player
waits for the slowest one.

**One second player, driven and recorded from here.** On the other machine, from an installed core checkout at the same
commit (Playwright refuses another version), run `bash skills/gm-qa-multiplayer/player-browser.sh`. It prints the address
of a browser that only the tailnet can reach; pass it as `--player-browser <address>`. The address lets its holder drive
that browser, so send it privately and never put it in an issue or a log.

## Writing a journey

Run only trusted game journeys: they execute as Node code and must obey the same host restriction. A game journey is
an ES module exporting `install(context)` and `play(pages, { match, reload, players, first })`: `pages` are this machine's
players, `first` is where they start among all `players`. Install observers before navigation, drive real inputs in `play`, and return `{ attacks: [a, b], ended: [true, true] }`. Each matching
attack observation has `{ id, from, to }`: the same event or state message must be observed in each browser, with
different sender and recipient seats. Do not return a pass for an arbitrary screen change. `problems` (your own fixed
sentences) fails the match, and `facts` (measurements) goes to the report: never put a URL, a code or a name in either.
Export `enter` and `start` when players join through the game's own menus, and `rematch` to leave the end screens for the
next lobby. The Blobs journeys observe the game's actual `net.state` bridge messages and read incoming or landed garbage
from the published seat snapshot; they do not change game state or require test hooks.

## Other skills and tools
Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm qa multiplayer`.
