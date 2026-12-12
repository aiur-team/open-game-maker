# Handheld export: requirements

**2026-12-11. Research only; nothing here is built.** Source: Kevin's request (verbatim below) and the research
notes in [research/](research/). Kevin was not in the session, so every clarification the brainstorm would have asked
was decided with a recommendation and is labelled **proposed default**. Items Kevin stated are **decided (Kevin)**.
Items that block a decision are **open** and listed in [architecture.md](architecture.md#open-questions).

> "just bought a miyoo mini flip, let's research a feature that lets players export games to it, steam deck, and
> similar popular retro emulator consoles. it would need to include export UX, asset bundling, import UX, controller
> support, and even a way to locally store high scores in games and then re-import them back into OGM. prioritize UX
> ease of downloading upgrades. if retro hardware supports internet, it should work seamlessly to access and sync
> games. for full consoles like steam deck id even be open to essentially shipping a UX that adds the OGM instance as
> a non steam game or shell that simply embeds the browser. controller support is extremely important and needs to
> menu settings to show and hide on screen controls with smart defaults. … prioritize MVP miyoo first and get really
> a way for agents to test and emulate locally as best as possible." — Kevin, 2026-12-11

Companion: [portable-game-standard.md](portable-game-standard.md) (another session, same day) owns what a *game*
declares and which SDK APIs it uses. This document owns export, install, updates, sync, the Mini runtime, the Deck
shell and the device-free test harness.

## Requirements

| # | Requirement | Label |
|---|---|---|
| R1 | A player can export an OGM game to the Miyoo Mini Flip from the OGM app | decided (Kevin) |
| R2 | Export also reaches the Steam Deck and "similar popular" retro handhelds | decided (Kevin); **later** phase |
| R3 | Export UX in the app, asset bundling, import/install UX on the device | decided (Kevin) |
| R4 | Upgrades are as easy as possible; on Wi-Fi hardware, access and sync are seamless | decided (Kevin), **top priority** |
| R5 | Controller support is first class; one menu setting shows/hides on-screen controls with smart defaults | decided (Kevin) |
| R6 | Games store high scores locally and re-import them into OGM | decided (Kevin) |
| R7 | On the Steam Deck, a shell that adds the OGM instance as a non-Steam game and embeds the browser is acceptable | decided (Kevin) |
| R8 | Agents can test and emulate every ticket locally with no device | decided (Kevin) |
| R9 | MVP is the Miyoo Mini Flip | decided (Kevin) |
| R10 | Pair once, then the device needs at most one button press ("Update all") to get every new game and Player version; no SD-card shuffling when Wi-Fi is on | proposed default |
| R11 | Without Wi-Fi, updating is one download in the app plus one copy to the card; Chromium users get "Write to SD card" instead | proposed default |
| R12 | A device update never bricks: staged install, keep one previous version, automatic rollback | proposed default |
| R13 | On-screen controls setting: Auto (default) / Show / Hide. Auto hides once a pad or keys are used or when the device profile has physical controls; shows on touch-only; reappears (and pauses) when the last pad disconnects | proposed default |
| R14 | The host stays the only controller layer (preference `controller-layer`); devices are described by input profiles, never by game code | decided (preference, 2026-11) |
| R15 | Controller prompts use icons, never letters (preference `controller-icons`, 2026-11-24) | decided (preference) |
| R16 | Scores are household-only, never a public leaderboard (standard decision S5) | proposed default |
| R17 | Anti-tamper fits a family app: signed records, server flags, owner approval; no attempt to stop a determined cheater | proposed default |
| R18 | Exports fail closed on rights (#1482 E2 gate) and name the blocking packs | decided (#1482 report §3.5) |
| R19 | Only games built for the standard's `mini` profile reach the Mini; Phaser/three.js games show why and point to Deck/Android | proposed default |
| R20 | No new keys, purchases or paid services; no deploys during research | decided (task rules) |
| R21 | **MVP acceptance: Kevin plays Blobs VS Blocks on his Miyoo Mini Flip** — solo Endless and Versus-CPU at least (online later), installed and updated the planned easy way (R10/R11 zip + "Update all"), on the Flip's buttons, with a score that syncs back to OGM. Supersedes R9's open subject | decided (Kevin, 2026-12-11: "blobs on flip is my MVP") |
| R22 | On the Flip, Blobs reads as Blobs (anime battle, intense) at phone-size quality; its art is derived from the existing Blobs assets, never invented; Kevin approves harness stills before hardware | decided (Kevin, same task) |
| R23 | Blobs' rules and CPU run unchanged on the Flip; only a new entry, renderer, asset/audio tier, input map and score wiring are added | decided (Kevin, same task) |

## Out of scope (this feature)

- Public leaderboards, online multiplayer on handhelds (rooms need sockets; the Player omits `multiplayer`).
- Running WebGL games on the Mini (no GPU; SwiftShader only — [research/devices-firmware-runtime.md](research/devices-firmware-runtime.md)).
- iOS, consoles other than the Deck, app-store distribution.
- Making existing Phaser/three.js games Mini-ready (standard §9: XL each; deferred) — **except Blobs VS Blocks, the MVP (R21, D19)**.
