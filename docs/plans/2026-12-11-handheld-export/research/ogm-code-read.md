# OGM code read: what handheld export builds on

Read-only study of `its-everdred/open-game-maker` at `c0961495` (2026-12-11) and `its-everdred/open-games` `main`.
Paths are repo-relative; line numbers are as of that commit.

## 0. Prior research this plan extends

- `docs/research/2026-12-01-game-export/report.md` (#1482, closed): ranks export targets (offline zip first,
  Android handhelds free after it, Miyoo needs a separate runtime), names `file://` risks (ES modules, `fetch`,
  `null` origin), proposes local-only saves and a rights gate on `audience`/`redistribution`, decisions D1–D4.
- `docs/research/2026-12-01-game-export/draft-tickets.md`: unfiled drafts E1 offline host page, E2
  `exportBlockers`, E3 local saves, E4 `gm export html`, E5 Download in the game menu, E6 export verification at
  640×480 and 750×560, E7 TIC-80 spike, E8 itch upload. This plan reuses E1–E6 and replaces E7 (see decisions.md).
- `docs/research/2026-12-10-external-games-integration-families.md`: wrapping Emscripten/SDL engines.
- Steam Deck appears nowhere in the repo before this plan.

## 1. Build and publish

- `gm build` — `packages/gm-cli/src/commands/build/index.ts:58`; checks `dist/` has a valid manifest and design.
- `gm publish` — `packages/gm-cli/src/commands/publish/index.ts:254`: worktree, `pnpm install`, build, test-mode build,
  test, then tars `dist/` + `FROM_REPO = ['manifest.json','design/design.json','achievements.json','assets.lock.json']`
  (:84) and POSTs to `${api}/internal/operator/games/<slug>/builds` (:776).
- `checkPublishDist` — `packages/gm-cli/src/dist-validation.ts:7`: needs `index.html`, `manifest.json`,
  `design/design.json`, `credits.json`; rejects root-relative `/assets/`; CSP check (`csp-check.ts`).
- `gmBuildArtifacts` — `packages/sdk/src/vite/index.ts:26-29,230-233` emits manifest, design, scenery, credits.
  Published builds use `base: './'` (relocatable). `__GM_BUILD__` ∈ `published|draft|test`.
- The API unpacks builds: `services/api/src/builds/publish.ts` `untarGz` (:108) → `buildDir` (:179) →
  `markComplete` (:208) → `precompressBuild` (:221). `services/builder` is the agent fleet, not a compiler.
- games-host (`services/games-host/src/server.ts`): disk `OGM_GAMES_ROOT/<gameId>/<buildId>/`, visible once
  `.complete` exists (`layout.ts:166,174`). URLs `/g/<game>/<build>/` (:426-443), `/d/` draft grant, `/p/`, `/l/`,
  `/a/<sha256>.<ext>` blobs (:449), `/game-cache.js` (:451). Headers from `gameHeaders()`
  (`packages/contracts/src/game-headers.ts:7`): CSP `script-src 'self' 'wasm-unsafe-eval'`, no inline scripts.
  Immutable verified files cache for a year; private launch mode 404s `/g/` and `/a/`.
- Releases: `BuildSchema`, `ReleaseSchema` (`packages/contracts/src/releases.ts:12,50`; release has `seq`,
  `version`, `buildId`, `kind`); tables `builds`, `releases`, `changeNotes` (`packages/db/src/schema/releases.ts`).
- Service worker `packages/host/src/sw/game-cache.ts` is pass-through (`classifyGameRequest` → `pass`, :8-12):
  **no offline cache today**, no PWA manifest.

## 2. Games today (open-games, 5 games, no `dist/` built)

| Game | Engine | Notes |
|---|---|---|
| blobs | three 0.186.1 | 3D iso, multiplayer |
| goblin-cellar | three | |
| dusk-helm | Phaser 4.2.1 | |
| house-of-loki | EmulatorJS mGBA (GBA ROM) via `packages/sdk/src/shim-mgba` | 240×160, `fit: fixed` |
| restorebound | Kaboom (plain canvas, Web Audio) | 320×240, own localStorage saves |

Templates: `templates/game-2d` (Phaser), `game-3d` (three), `game-multiplayer`. **None of today's games can run on
a Miyoo as built**; restorebound (320×240 canvas) and house-of-loki (a GBA ROM, which Miyoo runs natively via the
mGBA/gpSP RetroArch cores) are the closest.

## 3. Manifest and controls contract

- `gameManifestSchema` — `packages/contracts/src/game.ts:143`: `inputs.actions` (`button|axis|stick`, :188),
  `inputs.controls` (:192), `presentation {orientation, minLogical, fit}` (:200-204), `controlBindings` (:229),
  `saves`, `saveSchema`, `net`, `hostOrigin` (:181), `deterministic`.
- Control sets — `packages/contracts/src/input.ts:104-129`: `layout: stick|two-stick|dpad|tap`, `buttons` (max 5).
- Missing: device classes, gamepad-button declarations, Start/Select semantics, handheld profile.

## 4. Host controller layer (`@gm/host`)

- Normalized input `ActionFrame` — `packages/contracts/src/input.ts:25-41`
  `{playerIndex, tick, source: keyboard|pointer|touch|gamepad|network, actions: Record<string, boolean|number|{x,y}>}`.
  Games consume via `HostApi.input.on` (`game.ts:508`); SDK merges in `packages/sdk/src/input/merger.ts`.
- `packages/host/src/gamepad.ts`: `GamepadPoller` (:51) polls `navigator.getGamepads()`; `BUTTONS` a0 b1 x2 y3 lb4
  rb5 lt6 rt7 select8 start9 (:25-36); d-pad from buttons 12–15 (:220-224); deadzone 0.15; `defaultGamepadMapping`
  (:38) binds only `a,x,b,y,lb,rb`. Never checks `pad.mapping`; no device profiles; Start/Select never bound.
- `apps/web/src/lib/input/gamepad.ts`: second poller converting pad to keys for app menus outside play.
- `packages/host/src/overlay.ts`: `TouchOverlay` (:51); `refreshVisibility` (:724-733) hides when not enabled,
  loading, layout `none`, not `(pointer: coarse)` (:79-80), or suppressed 2 s after pad/keyboard input (:135-141).
  **No user setting to show/hide on-screen controls.**
- `packages/host/src/settings.ts`: `SettingsController` forwards `PlayerSettings` (`game.ts:485-501`: mute, volume,
  musicVolume, haptics, touchSide, textScale, reduceMotion, reduceFlash, shakeStrength, effectIntensity,
  gameOptions, keyboardBindings). Defaults `apps/web/src/features/editor/hud/settings.ts:4-14`, stored in
  localStorage `ogm.settings`; UI `SettingsScreen.tsx`.
- Bridge — `packages/contracts/src/bridge.ts:29` envelope `{v:1,id,t,payload,replyTo?}` over MessagePort; game posts
  `hello` every 250 ms; 256 KiB / 120 msg/s caps; host→game `input.frame`, `viewport`, `settings`,
  `lifecycle.pause/resume`, `save.restore`, `net.*`, `test.*`.
- `packages/host/src/frame.ts:111-114`: `createGameFrame` requires an http(s) games origin distinct from the app;
  `file://` throws `HostError('invalid-origin')`.
- `packages/host/src/viewport.ts`: sends `{w,h,dpr,orientation,safe}`.
- `packages/host/src/replay.ts` (`replaySchema` v1, `inputs[{tick, frame}]`, keyframe fingerprints) and
  `replay-runner.ts` (`replaySession` at 60 Hz) — exposed as `gm replay <file> --dist`.
- Minimal hosts: `packages/gm-verify/shell/host-shell.ts` (81 lines, `gm run`), `packages/host/test/app/main.ts`,
  `packages/sdk-conformance/src/host-page/main.ts`, and hostless `installStandaloneHost(build)`
  (`packages/sdk/src/shim-mgba/standalone.ts:4`).
- `boot()` needs `hostOrigin` or `document.referrer` (`packages/sdk/src/core/boot.ts:42-44,91-93`).

## 5. Saves, achievements, scores

- `SaveMachine` (`packages/sdk/src/saves/machine.ts`) sends `save.write`; the app persists via
  `apps/web/src/features/editor/api.ts:300 putSave` (lease, gzip PUT, `idempotency-key: <deviceId>:<seq>`).
- `SaveClient` + IndexedDB `Outbox` (`packages/sdk/src/saves/client.ts:42`, `outbox.ts:37`) exist but only tests use them.
- Routes `/api/v1/games/:gameId/saves` (`packages/contracts/src/saves.ts:97`, `services/api/src/saves/routes.ts:125-234`).
  Tables `save_slots`, `save_revisions` (has `device_id`, `client_seq`), `play_leases` (`packages/db/src/schema/saves.ts`).
- Achievements: `createAchievements` (`packages/sdk/src/achievements.ts:14`), routes
  `services/api/src/achievements/routes.ts:55-96`, tables in `packages/db/src/schema/achievements.ts`.
- **No leaderboard / high-score API, table or route exists.**

## 6. Auth

- Better Auth (`services/api/src/auth/auth.ts:119-143`): magicLink, passkey, `bearer()`, optional Google; allow list.
- `services/api/src/auth/principal.ts:20`: session cookie or `Authorization: Bearer`; roles `player|maker|admin|qa`;
  "no families" (Kevin 2026-12-09, :48).
- Other tokens: `ogw1.` ws-token (5 min HMAC), `gmj1.` job tokens. **No device-code flow, device pairing or
  long-lived device credential.**

## 7. Rooms

Colyseus relay (`services/rooms`); the app relays `net.*` bridge messages; games never open sockets. An offline
export needs a host that omits the `multiplayer` capability (`packages/sdk/src/core/host-api.ts:60,84,158`).

## 8. Test tooling

- Viewports: `packages/gm-verify/src/browser.ts:26` (desktop, phone, tablet), `packages/contracts/src/image-slots.ts:3`,
  `PLAYTEST_SIZES` (`gm-verify/src/qa/playtest.ts:6`). **No 640×480, 750×560 or 1280×800 profile.**
- Scripted input: gm-verify `--inputs` (`gm-verify/src/inputs.ts:11-38`); virtual standard gamepad journey step
  `{"do":"pad",...}` overriding `navigator.getGamepads` (`gm-verify/src/qa/journey.ts:63`, `src/qa/player.ts:252-280`).
- `GmTestHooks` (`game.ts:410`): `advanceTime`, `renderAt`, `inject`, `setSeed`, `restore`.
- sdk-conformance c01–c12. No golden-screenshot tests (visual gates use `gm look`).

## 9. Rights and preferences

- `restrictedReason` (`packages/gm-cli/src/assets-export/plan.ts:35`) allows only `redistribution === 'free'`.
- `preferences/owned-assets-private-use.json` (2026-12-08): nothing redistributed; keep licences for a future export.
- `preferences/controller-layer.json` (host-only controls), `controller-icons.json`, `pixel-integer-scale.json`,
  `no-backwards-compat.json`.
- `skills/gm-input/SKILL.md`: host is the only controller layer; "never claim universal device support".

## 10. PR conventions

`AGENTS.md:55-68`; `## Related work` with `Reused:`/`Overlap:`/`Verdict:` enforced by `relatedWorkProblems`
(`packages/gm-cli/src/related-work-check.ts:16`); docs-only diffs (`.md`) exempt. A `.json` file makes the PR
non-docs-only, so the section is checked.
