# LV8 — LÖVE conformance fixture (CC0) in gm-verify

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 2.0 agent-days · **Lane:** love
**Depends on:** LV7 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

An original CC0 `.love` fixture runs the shim conformance kit through the LÖVE preset in Chromium and WebKit.

## Scope

Add `packages/gm-verify/fixtures/shims/love/` (tiny `main.lua`, `conf.lua`, tone and image generated in code) writing tick, input, audio and save counters to `/home/web_user/love/ogm-fixture/counters.txt`. Add `packages/gm-verify/test/shim-love.browser.test.ts` registering `registerShimConformance` with a session that reads counters through `Module.FS`. Add it to the template's conformance example.

## Non-goals

No upstream game assets.

## Reuse target

`shim-emscripten.browser.test.ts`; the jsloop conformance session.

## Acceptance

- [ ] 8/8 scenarios pass in Chromium; WebKit run recorded
- [ ] `nativeInputs` stays 0 with a real gamepad and keyboard attached
- [ ] Fixture contains only original code and generated media

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Input once | one host `confirm` | `inputDowns` 1, `nativeInputs` 0 |
| Save round trip | write, capture, reopen | counter restored |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV8.md` before implementation is released.
