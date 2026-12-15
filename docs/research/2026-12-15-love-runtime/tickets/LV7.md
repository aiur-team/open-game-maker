# LV7 — LÖVE preset: pinned love.js 11.5, glue patches, game.love, Lua boot layer

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 3.0 agent-days · **Lane:** love
**Depends on:** LV6 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

`@gm/sdk/shim-emscripten/love` turns a folder of LÖVE game files into a staged, pinned love.js 11.5 build that boots under the prebuilt profile with no edits to the game folder, and documents it in `docs/reference/shim-love.md`.

## Scope

Pin `Davidobot/love.js@c4f04e1` `src/compat/{love.js,love.wasm}` by sha256 as a core runtime input (stage once per release). Declare glue patches: expose `FS` on `Module`; remove the IDBFS mount and `beforeunload` sync; replace `_emscripten_run_script`'s `eval` with a host-routed no-op; drop the version-mismatch alert. Build `game.love` deterministically (sorted entries, fixed mtimes) from the pinned game folder, renaming the game's `conf.lua`/`main.lua` to `game-conf.lua`/`game-main.lua`. Stage the Lua boot layer `ogm-boot/{conf.lua,main.lua,guards.lua,triangulate.lua}`: version override, safe `love.filesystem.read`/`load` on missing files, pure-Lua triangulate fallback, `love.thread` stub, host pause/resume → `love.focus`, dispose → `love.quit`, `openURL` and `setTextInput` → host messages. Map `t.identity` → `saveRoot`. Config `LoveConfigV1 {gameDir, identity, saveFiles, keys, textInput}`.

## Non-goals

No source rebuild. No game-specific behaviour.

## Reuse target

LV6 profile; the stage-time Lua shim proven in the probe (private tracking issue).

## Acceptance

- [ ] Stage output is byte-identical across two runs
- [ ] The LV8 fixture and the first LÖVE game boot with their folders unchanged
- [ ] Reading a missing file returns `nil, err` instead of aborting
- [ ] `docs/reference/shim-love.md` lists every patch and Lua guard with its reason

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Deterministic | stage twice | same sha256 for game.love |
| Missing read | `love.filesystem.read("nope")` | `nil` + message, game keeps running |
| Degenerate polygon | triangulate a 2-point polygon | Lua error caught by `pcall` |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV7.md` before implementation is released.
