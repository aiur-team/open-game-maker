# LV8 — LÖVE conformance fixture (CC0) in gm-verify

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 2.0 agent-days · **Lane:** love
**Depends on:** LV7 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

An original CC0 `.love` fixture runs the shim conformance kit through the LÖVE preset in Chromium and WebKit, so any future LÖVE game inherits a tested runtime.

## Scope

Add `packages/gm-verify/fixtures/shims/love/` (tiny `main.lua`, `conf.lua`, CC0 tone and image generated in code) that writes tick, input, audio and save counters to `/home/web_user/love/ogm-fixture/counters.txt`. Add `packages/gm-verify/test/shim-love.browser.test.ts` registering `registerShimConformance` with a session that reads the counters through `Module.FS`. Add the fixture to the template's conformance example.

## Non-goals

No game assets from any upstream.

## Reuse target

`shim-emscripten.browser.test.ts` structure; jsloop conformance session.

## Acceptance

- [ ] 8/8 scenarios pass in Chromium; WebKit run recorded
- [ ] Fixture contains only original code and generated media

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Input once | one host press of `confirm` | `inputDowns` 1, `nativeInputs` 0 |
| Save round trip | write, capture, reopen | counter restored |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV8.md` before implementation is released.
