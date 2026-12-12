# App screen parity

`screens.json` connects each designed screen to its exported HTML `source`, app `route`, deterministic `fixture`,
supported `viewports`, required `fonts`, and matching `parts` selectors. `implementation` and `resources` are workspace-relative paths;
a trailing slash covers a directory. A screen using only system fonts records an empty `fonts` list. An entry without
a source is not selected. Colocated tests under implementation directories are excluded from selection. Change selection compares individual
inventory entries and selects a screen when its source, a declared resource, or its implementation changes. It compares
commits from the merge base of the supplied revision and HEAD, not uncommitted files. Add a screen only after its design is approved and its
fixture and offline resources are reproducible.

The New Game entry uses the exported genre canvas in `prototypes/ogm-glass/NgGenre.html`. Kevin approved this direction
with a selection indicator and label on 2026-12-11. The updated canvas still needs registration for offline parity capture
(#2551). The inventory's `pendingDesignUpdate` records that limitation, and the report cannot pass until an updated
source replaces it and the field is removed. The current export still produces an advisory comparison and a sheet; it
must not be presented as the completed approved design. Its fixture signs in a synthetic creator, mocks the app APIs, visits `/new`,
and chooses Adventure and RPG as in the artboard. It removes only the initial title-screen poster and its preloads from
the served app shell; those are gone by the time this route is visible and need host-local title-town assets. The app's
JavaScript, CSS and route are otherwise the built app. Unexpected API calls, failed resources, external requests and
missing parts are errors. Inline image data, including CSS backgrounds, is rejected because it cannot be verified by
the resource capture. The original prototype stays unchanged.

The Fredoka and Nunito font files are from the Google Fonts repository at commit
`97b86ff6f36da243cc5de16185f9e82eebec2970`; each font's SIL Open Font License is alongside it. During capture the
fonts stylesheet is redirected to these local files for both the artboard and app; no network access is needed.

Install Playwright Chromium with `pnpm --filter @ogm/gm-verify exec playwright install chromium`. From a clean
repository root, build the app and record its source revision before running parity. `app-build` archives the committed
HEAD, installs the app's dependencies from the local pnpm store with the frozen lockfile, and builds in that isolated
copy without host `VITE_*` overrides or ignored local files. Run `pnpm install --frozen-lockfile` first to populate the
store:

```sh
gm design changed origin/main --app
gm design app-build
gm design parity --app --screen new-game --out /tmp/app-parity
```

`--dist` chooses another built app directory. Only listed viewport sizes are compared; others appear in `notDesigned`.
The report records the Git head, whether the checkout is dirty, source and design-resource hashes, a fingerprint of
the supplied app build, frame and part scores, errors and `pass`. `app-build` runs the web build and records its HEAD
and output fingerprint in the build directory. Parity cannot pass if that receipt is absent, stale, or does not match
the captured build. Design resources must be committed files. A `pendingDesignUpdate`, missing resource or capture error cannot pass. A dirty tree cannot pass either. The command
returns 1 for visual differences and tool errors.

Core CI selects app screens against the pull request's base commit. When selection returns at least one screen, the
**App design parity (advisory)** job builds the app once and compares each selected screen at its declared viewports.
Look for warnings in the job and download the JSON reports and available comparison sheets from the `app-design-parity` artifact. Parity
results and job failures are advisory. Pull requests with an empty selection skip the job.

The plain selection format is `app <screen>`; with `--json` it is an array of `{ "app": true, "screen": "..." }`.
Without `--app`, selection and parity retain the existing game interface and behavior.
Use a fresh `--out` directory for each run: malformed CLI arguments are rejected before any existing report is replaced.

## VoiceLive

The VoiceLive canvas export has separate phone, short landscape and desktop artboards. The capture script extracts the
approved r10 artboards from commit `796b3e5db` and compares them to a signed-in Edit tab with an active VoiceLive call.
Run it on a render host. If the approved commit is missing from your checkout, fetch `origin main` first.

1. Build the parity scorer with `pnpm --filter @ogm/gm-cli exec tsc -b`.
2. Start Chromium with an unused loopback remote debugging port and a separate user data directory. Sign in to the
   app build under review, open Edit for a real game, and start a two-way voice call. Speak and wait for the reply
   so both sides have captions.
3. While the call is open, run the capture with a fresh output directory and the browser's loopback endpoint.

```sh
node apps/web/design-parity/capture-voice-live.mjs "$review_dir" http://127.0.0.1:19261
```

The script captures 390×844, 844×390 and 1440×900 from the same call. It restores the browser viewport when it
finishes. The comparison sheets show the artboard on the left and the app on the right. The report checks part
bounds within 2 CSS pixels. Image scores are advisory because a real game and call have a different backdrop,
transcript and timer. Inspect the sheets alongside the scores. Keep captures from private games in the internal
review directory. Supplying only the output directory renders the artboards and records their bounds.
