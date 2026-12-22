# App screen parity

`screens.json` connects each designed screen to its exported HTML `source`, app `route`, deterministic `fixture`,
supported `viewports`, required `fonts`, and matching `parts` selectors. `implementation` and `resources` are workspace-relative paths;
a trailing slash covers a directory. A screen using only system fonts records an empty `fonts` list. An entry without
a source is not selected. Colocated tests under implementation directories are excluded from selection. Change selection compares individual
inventory entries and selects a screen when its source, a declared resource, or its implementation changes. It compares
commits from the merge base of the supplied revision and HEAD, not uncommitted files. Add a screen only after its design is approved and its
fixture and offline resources are reproducible.

The New Game entry uses the five pictures of the Genre step that [Kevin approved on 2026-12-21](https://github.com/its-everdred/open-game-maker/issues/3366#issuecomment-7919635205),
in `prototypes/ui/new-game/`. The board `NgGenre` is older.

The fixture signs in a synthetic creator, mocks the app APIs, visits `/new`, and chooses Adventure and RPG as in the
approved pictures. The fixture removes the initial title-screen poster
and its preloads from the served app shell because they require host-local title-town assets and disappear before `/new` is visible. The app's
JavaScript, CSS and route are otherwise the built app. Unexpected API calls, failed resources, external requests and
missing parts are errors. Inline image data, including CSS backgrounds, is rejected because it cannot be verified by
the resource capture.

The `new-game-logo` entry uses the [NgLogo canvas](../../../docs/design/ux-canvas/project/NgLogo.dc.html) at
390×844 ([Kevin approved the board in #3049](https://github.com/its-everdred/open-game-maker/issues/3049#issuecomment-7806440433)).
Its fixture visits `/new?step=logo` and reaches the board's sample state: it generates
from "Chunky storybook letters, warm orange and gold", and answers with
the two "Cozy Adventure" word marks. The board draws them as live text at each slot's size, so `new-game-logo/` has
one image per slot (preview, option 1, option 2) for the 390 and 1440 boards, each rendered from the board's
`.lgo-t a` / `.lgo-t d` at that slot's content box (whole pixels, 1x, transparent), and the fixture shows each slot its
own image unscaled. The app path for generated logos is unchanged: one image per option. The opening request stays
pending so only that exchange shows. `new-game-logo-typed` continues to the board's typed state. Parity compares the header, preview, composer and Skip/Next row; the composer part differs from the board until the
canvas carries Kevin's 2026-12-20 form (one field with + and mic, Generate, no fonts).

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
**Design check** job builds the app once, compares each selected screen at its declared viewports and decides with
`scripts/design/gate.mjs`. A change to a screen's `own` files must name the design and match it; a change to shared parts
may keep the differences listed in `known`, but add none. `gate.mode` is the switch: `warn` comments, `block` fails the
merge. The reports and comparison sheets are in the `app-design-parity` artifact. Pull requests with an empty selection
and no design change skip the job. An entry with `picture` is compared with the pictures Kevin approved instead of a board.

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
