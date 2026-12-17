# Per-game gap notes

The [December 16 census](../portable-game-standard.md#9-per-game-gap-table) uses [Open Games main at
`936a8865eb28b85c80fb9df92fd25717728e1c33`](https://github.com/its-everdred/open-games/tree/936a8865eb28b85c80fb9df92fd25717728e1c33/games).
Blobs and RestoreBound declare five targets between them. The other three manifests have no portable target
declarations at that revision. The [capstone research](../../../research/2714.md) describes the scope and method.

| Game | Declared targets | Game work |
| --- | --- | --- |
| [Blobs VS Blocks](blobs.md) | Web, Deck, Android handheld | [PGS-21](https://github.com/its-everdred/open-games/issues/1841) |
| [Goblin Cellar](goblin-cellar.md) | None | [PGS-22](https://github.com/its-everdred/open-games/issues/1842) |
| [Dusk Helm](dusk-helm.md) | None | [PGS-23](https://github.com/its-everdred/open-games/issues/1843) |
| [House of Loki](house-of-loki.md) | None | [Web emulator update](https://github.com/its-everdred/open-games/pull/1942) |
| [RestoreBound](restorebound.md) | Deck, Android handheld | [PGS-24](https://github.com/its-everdred/open-games/issues/1844) |

The initial findings and recommendations use Open Games `6ef1ed5` and Open Game Maker `c0961495`. Source paths in
those sections are relative to `games/<slug>/` or to the core repository for `packages/` paths. The current direction
uses the full OGM web app on handhelds. [Handheld app acceptance](https://github.com/its-everdred/open-game-maker/issues/2933)

## Verification

The CLI journeys ran with the host CLI built from Open Game Maker `170f453d835faaf14f81fc3e8a30bd866dc9980d`.
The boot diagnostic used the verifier built from the core census revision in the capstone research.

1. Use the pinned Open Games source and install with `pnpm install --frozen-lockfile`. In each game directory,
   enumerate the targets with `jq -r '.portable.targets[]?' gm.manifest.json` and run
   `gm check portable --profile <profile> --json` once per declaration. For Blobs,
   stage `assets/budget.json` and `assets/budget-report.json` from the matching release into `public/assets/` in the
   scratch checkout before running the check.
2. For the profile journeys, stage from the approved releases. For Blobs, copy `a/`, `media/`, and the JSON asset
   manifest, cache plan and budget reports into the corresponding directories under `public/`. For RestoreBound,
   copy `media/` into `public/media/`. Use the original files without their Brotli sidecars. Then run
   `pnpm --filter @game/<slug> exec vite build --mode draft` from Open Games. The profile shell’s test-mode handshake
   needs a draft build. Run `GM_VERIFY_SOFTWARE_GL=1 gm verify profile <profile> --dist <draft-dist> --out <results> --json`
   inside the game directory. Deck runs at 1280×800 with and without network access. Android handheld runs offline at
   640×480 and 1920×1080.
3. The desktop Web journey uses `gm qa drive --url <build-url> --journey qa/journeys/laptop-keys.json --json`. The
   published app path needs a current QA session. The standalone loopback path exercises the game’s Web build.

The size reported for an installed release comes from summing its regular files. For a draft, use the verifier’s
`bundleBytes`. The verifier’s `peakBytes` is the maximum sampled Chromium working set across the reported lanes. It
counts JS heap and tracked decoded image and audio buffers.

For a boot sample, the diagnostic uses the same draft, capture shell, profile viewport and CPU throttling with
SwiftShader Chromium. After `__gmBootReady` and iframe acquisition it calls `measureProfile` three times, 500 ms apart,
and reports the largest working-set sample. These samples cover the first viewport before inputs. The full journey
and device RAM require their own measurements. [Profile probe](../../../../packages/gm-verify/src/profile/measure.ts) · [App acceptance](https://github.com/its-everdred/open-game-maker/issues/2933)
