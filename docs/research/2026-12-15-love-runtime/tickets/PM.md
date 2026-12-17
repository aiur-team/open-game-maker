# PM tickets — the first LÖVE game (private repo)

These tickets live in the private game repo's tracker because they name game internals. This page holds their public contract only.

| ID | Title | Cx | Agent-days | Depends on | Outcome |
|---|---|---|---|---|---|
| PM1a | Game data: manifest, credits, rights, lock, catalogue card | 2 | 1.0 | LV1, LV2, LV10 | `ogm/gm.manifest.json`, `credits.json`/`RIGHTS.md` converted from the upstream credit files, vendored lock entries for every media file, a catalogue card from the game's own logo, private visibility. |
| PM1b | Adapter scaffold on the LÖVE preset | 1 | 0.5 | PM1a, LV7 | `ogm/src/adapter.ts` and `ogm/love.config.ts` on the preset; CI stages and builds. |
| PM2 | Adapter config: saves, input map, host touch layout, hide own stick | 2 | 1.5 | PM1b | Save files and identity; actions → keys; host touch layout; hide only the game's own movement stick; pinch and drag still work; pause → `love.focus`. |
| PM3 | Upstream-candidate fixes as labelled patches | 1 | 0.5 | PM1b | Small patches with `Upstream-Status` headers applied at stage time; the game folder stays untouched. |
| PM4 | Conformance and journeys on the real game in CI | 2 | 1.5 | PM2, PM3, LV8 | First run, continue after reload, move, pause, touch, in Chromium; WebKit recorded. |
| PM5 | Capstone: private draft live, cloud save on two devices, iPhone QA | 3 | 2.0 | PM4, LV9, #2698 | Registered private (`--folder .`), published through #2698, cloud save across two devices, iPhone audio/touch/text/boot time/memory, no public listing. |
| PM6 | Upstream PR to the original repo after PM5 | 1 | 0.5 | PM5 | PR with the fixes and optionally `ogm/`, framed as generic web hooks; Kevin approves first. |

Gates: PM5 needs Kevin's device QA and #2698; PM6 needs Kevin's approval of the upstream PR.
