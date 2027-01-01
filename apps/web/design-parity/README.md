# App screen parity

`screens.json` connects each designed screen to its exported HTML `source`, app `route`, deterministic `fixture`,
supported `viewports`, required `fonts`, and matching `parts` selectors. `implementation` and `resources` are workspace-relative paths;
a trailing slash covers a directory. A screen using only system fonts records an empty `fonts` list. An entry without
a source is not selected. Colocated tests under implementation directories are excluded from selection. Change selection compares individual
inventory entries and selects a screen when its source, a declared resource, or its implementation changes. It compares
commits from the merge base of the supplied revision and HEAD, not uncommitted files. Add a screen only after its design is approved and its
fixture and offline resources are reproducible.

Every address of the app is in `screens.json`: as the `route` of a screen, under `waiting` with the boards it still has
to be tied to (also when another of its boards is tied already), or under `none` with the reason it has no design. A
test of the web app compares the three with the router, so a new page has to say which one it is. Move an address from
`waiting` to `screens` with its fixture (in `packages/gm-cli/src/look/`, one `parity-app-*.ts` for each part of the
app) and one part per thing a person would notice. One entry has one board, so a landscape or
desktop board gets its own entry. A board is compared at the size it was drawn for.
When a board draws several pages side by side, `page` is the selector of the one to compare. When the source is a
`design.json` of `prototypes/ui/`, `page` is the name of one of its pages; the check opens it with that page's own steps.

`only` names the part that is compared in place of the whole frame, for a design approved for that part and not for the
page around it. With `from`, the parts are measured from a box that the app shows at another place on its page.
The other parts are compared as always. An entry with `only` does not hold what no part names: say so on the PR.

`known/` has one picture for each size of a screen that differs from its design on main: the design, the app and the
difference (black where they are the same). It is the check's own sheet, `parity-<screen>-<size>.png`, saved as WebP.
Remove it together with the screen's last `known` entry.

The New Game entry uses the five pictures of the Genre step that [Kevin approved on 2026-12-21](https://github.com/its-everdred/open-game-maker/issues/3366#issuecomment-7919635205),
in `prototypes/ui/new-game/`. The board `NgGenre` shows the state before that approval: on 2026-12-20 Kevin asked for the
sword, the pickaxe and a small text area for an own genre, and on 2026-12-21 approved these pictures with Tabletop, both
icons and the typed "Other". The pictures are the target until the board is corrected. Its eleven `known`
entries on the phone sizes are the tiles' glass tint only: the shared tiles got their glass later (the glass edge, "glass is
for what you press"), every other New Game step equals its board with the same tiles, and the phone layout changes no
surface. Layout, icons, words and picks equal the pictures.

The fixture signs in a synthetic creator, mocks the app APIs, visits `/new`, and chooses Adventure and RPG as in the
approved pictures. The fixture removes the initial title-screen poster
and its preloads from the served app shell because they require host-local title-town assets and disappear before `/new` is visible. The app's
JavaScript, CSS and route are otherwise the built app. Unexpected API calls, failed resources, external requests and
missing parts are errors. Inline image data is rejected, except in CSS when the browser can decode it.
The castle town behind the title is only on the host, so the boards' picture of it stands in.

The `new-game-logo` entry uses the [NgLogo canvas](../../../docs/design/ux-canvas/project/NgLogo.dc.html) at
390×844 ([Kevin approved the board in #3049](https://github.com/its-everdred/open-game-maker/issues/3049#issuecomment-7806440433)).
Its fixture visits `/new?step=logo` and reaches the board's sample state: it generates
from "Chunky storybook letters, warm orange and gold", and answers with
the two "Cozy Adventure" word marks. The board draws them as live text at each slot's size, so `new-game-logo/` has
one image per slot (preview, option 1, option 2) for the 390, 844 and 1440 boards, each rendered from the board's
`.lgo-t a` / `.lgo-t d` at that slot's content box (whole pixels, 1x, transparent), and the fixture shows each slot its
own image unscaled. The app path for generated logos is unchanged: one image per option. The opening request stays
pending so only that exchange shows. `new-game-logo-typed` continues to the board's typed state. Parity compares the header,
its Back, title and switch, the preview, the options, the composer and Skip/Next. Sideways the options are not a part of their own:
the board's AI badges, which the creator had removed, are too large a share of the smaller tiles.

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
**Design check** job builds the app once (about 3 minutes in all), compares each selected screen at its declared
viewports and decides with `scripts/design/gate.mjs`. It is part of `required`, so a screen that left its design, or
could not be captured, blocks the merge. A change to a screen's `own` files must also name the design in a `Design:`
line. `known` lists what main already differs in (`390x844 header`); those parts may stay as they are until the screen
or its design is brought up to date, every other part must match. Take an entry out when it matches again, and never add
one to get a change through: a new difference needs Kevin's words in a `Design exception:` line
([how](../../../skills/gm-core/references/design-port.md)). A new request the app makes on a captured screen needs a mock
in the fixtures beside `packages/gm-cli/src/look/parity-app-fixtures.ts`. The reports and comparison sheets are in the `app-design-parity`
artifact. An address under `waiting` or `none` is not looked at; pull requests that touch no
listed screen and no design skip the job. An entry with `picture` is compared with the pictures Kevin approved instead
of a board.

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
