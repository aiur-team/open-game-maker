# LV7 — LÖVE preset: pinned love.js 11.5, glue patches, game.love, Lua boot layer

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 3.5 agent-days · **Lane:** love
**Depends on:** LV6 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

`@gm/sdk/shim-emscripten/love` stages a folder of LÖVE game files into a pinned love.js 11.5 build that boots under the prebuilt profile with no edits to the game folder, documented in `docs/reference/shim-love.md`.

## Scope

- Pin `Davidobot/love.js@c4f04e1` `src/compat/{love.js,love.wasm}` by sha256 as a core runtime input.
- Glue patches (anchored): expose `FS` on `Module`; remove the IDBFS mount and `beforeunload` sync; replace `_emscripten_run_script`'s `eval` with a host-routed no-op; drop the version-mismatch alert; **mask native input** (set SDL's keyboard element to the shim's private element via `ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT` in `preRun`; `navigator.getGamepads` returns `[]` inside the frame); **route the `AudioContext` constructor** through LV5 `audio-context.ts`.
- **Pointer:** touches on the game area reach SDL through the existing host pointer layer (`connectExternalPointer`/`createDomPointerSink`, `packages/sdk/src/external/pointer.ts`) so pinch, twist and drag work alongside the host overlay.
- Deterministic `game.love` (sorted entries, fixed mtimes) from the pinned game folder, renaming the game's `conf.lua`/`main.lua` to `game-conf.lua`/`game-main.lua`.
- Lua boot layer `ogm-boot/{conf.lua,main.lua,guards.lua,triangulate.lua}`: version override, safe `love.filesystem.read`/`load` on missing files, pure-Lua triangulate fallback, `love.thread` stub, host pause/resume → `love.focus`, dispose → `love.quit`, `openURL` and `setTextInput` → host messages.
- `LoveConfigV1 {gameDir, identity, saveFiles, keys, textInput}`; `t.identity` → `saveRoot`.

## Non-goals

No source rebuild. No game-specific behaviour.

## Reuse target

LV6; LV5; the stage-time Lua shim proven in the probe.

## Acceptance

- [ ] Stage output is byte-identical across two runs
- [ ] An inline mini `.love` built in this ticket's own test boots in the frame runtime, reads a missing file without aborting, and survives a degenerate triangulate
- [ ] Physical key and gamepad events produce no engine input
- [ ] `docs/reference/shim-love.md` lists every patch and Lua guard with its reason

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Deterministic | stage twice | same sha256 |
| Missing read | `love.filesystem.read("nope")` | `nil` + message |
| Native input | real `keydown` on window | engine sees nothing; host action does |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV7.md` before implementation is released.
