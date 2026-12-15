# LÖVE runtime planning pack

Feature: `love-runtime`; ticket prefix `LV` (core) and `PM` (private game repo); plan version 1; 2026-12-15.
Status: **held for Kevin's sign-off.** Tickets are filed with `hold:kevin-review` and no `agent:*` label.

Goal: run LÖVE games in OGM through the standard shim layer, starting with one private external LÖVE game, without
duplicating middleware, and in a way House of Loki also uses.

[Requirements](requirements.md) · [Plan](plan.md) · [Build order](build-order.md) · [Graph](graph.json) ·
[Tickets](tickets/) · Prior art: [love.js](prior-art/lovejs.md), [asset hosting](prior-art/asset-hosting.md),
[adapter upstreaming](prior-art/adapter-upstreaming.md) · Grounding: [shim layer](grounding/shim-layer.md),
[host contracts](grounding/host-contracts.md), [assets](grounding/assets.md)

## Decisions taken in the spike (Kevin, 2026-12-15)

1. Milestone 1 = private play end to end (boot, pause, input, audio, cloud saves, card, credits).
2. Runtime = prebuilt single-thread love.js 11.5, pinned and patched at stage time.
3. Upstream redistributable assets stay in the game's repo as hash-pinned `vendored` entries.
4. The game's OGM layer lives in an `ogm/` folder in the fork; upstream PR only after it works end to end.
5. Revive #2703's Emscripten shim as the single Emscripten family.

## Evidence

OGM main `aeb5922e9`; Open Games main `adaedaaf`; PR #2767 head `5de3461e3`; love.js `Davidobot/love.js@c4f04e1`.
A headless-Chromium probe booted the first LÖVE game under love.js with stage-time Lua shims only: title,
character creation, play, arrow-key movement, and a save that survived a reload. The unmodified game aborted in
under a second on two native LÖVE exceptions love.js cannot catch. Probe details are in the private game repo.

Grounding and prior-art reports were written by research agents and lightly redacted to keep private game details
out of this public repo.
