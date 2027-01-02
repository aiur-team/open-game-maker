# Open Game Maker: operating notes for coding agents

## App screens: copy the approved design

An approved design is finished code; the build adapts it to production and the picture stays the same. Find the screen
in `prototypes/ui/<screen>/` (`design.json` names its pages, version and approval); a screen without a folder there has
its board in `docs/design/ux-canvas/project/` (`prototype-map.md` beside it names the current one). Copy the design's
markup, layout and CSS. Where the app has the real component (`apps/web/src/components/glass`, catalogue at
`/settings/tools/ui`), use that component and make it match the design; a part the app lacks joins that library, with the
design's CSS, in the same pull request. Only a screen with no design is built from the library alone. The steps and the
comparison are in [design-port.md](skills/gm-core/references/design-port.md).

## Commands

- For a playable prototype round, run `gm live-build` in the game folder after each change and attach `https://<app-host>/live/<slug>/<ticket>?scenario=<name>` to the round.
- Install exactly from the lockfile: `pnpm install --frozen-lockfile`.
- Before committing, run `pnpm exec prettier --write <changed files>`; the installed pre-commit hook also formats and re-stages staged files.
- Run the repository gates: `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`.
- The [core source size gate](scripts/source-size.mjs) caps JS, TS, CSS, C and headers, Python, `.sh`, and Elixir source files at 500 lines, JS and TS functions at 100, and React components at 250.
- Test one package with `pnpm --filter @ogm/<pkg> test`; Python workers use `make test` after OGM-009.
- Browser tests use Playwright on Chromium with `--use-angle=gl-egl --enable-gpu --ignore-gpu-blocklist`; set
  `GM_VERIFY_SOFTWARE_GL=1` for SwiftShader (CI does).
  For web app specs, do CI's steps: `pnpm install --frozen-lockfile`, then
  `pnpm --filter '!ogm' --filter '!@ogm/voice-host' -r --if-present run build`, then
  `GM_VERIFY_SOFTWARE_GL=1 pnpm --filter @ogm/web e2e <spec names> --workers=2 --trace off`. `e2e` first runs
  `prepare:browser`; calling `playwright test` yourself skips it, and a plain build loads games from a port the test
  servers do not use, so editor specs time out.
- A machine may carry another Chromium revision than Playwright asks for (cloud sessions do; do not download one).
  Make a scratch `PLAYWRIGHT_BROWSERS_PATH` that links the installed browser and headless shell folders under the
  asked names. A newer browser can differ from CI: Chromium 159 reports `align-self: flex-start` as `flow-start`,
  which fails one phone test in `build-chat.spec.ts` there only.

## Layout

Product code lives in `apps/*`, `packages/*`, `services/*`, `skills/*`, `templates/*`, `scripts/py/*`, and `ops/`
(see `docs/plans/ogm-v1-build/architecture.md` §2 on the `research` branch). Package names are `@ogm/<dir>`;
the engine-side exceptions are `@gm/sdk` and `@gm/host`.
Setting up a host: `SETUP.md` (generated from `apps/site/content/setup.yaml`; edit the YAML).
The UI library's gate (`node apps/web/tools/ui-lint.mjs`) fails a raw colour, a box-shadow or backdrop-filter recipe,
or a raw control outside `components/glass`, so a design's CSS for such a part goes into the library
(`docs/design/ui-library.md`); a screen's own stylesheet holds its layout.
Game-dev direction (how games, reviews, assets and the in-app agents work) lives only in `skills/` and `preferences/`:
start from `skills/gm-core/SKILL.md`; the in-app agents' entry skills are `gm-new-game` and `gm-editor`.
Game tickets: A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer's hint. The implementer
decides: first, and again when the problem turns out to be another one, compare the hint with the problem,
then take, add or drop roles.
`gm skills role <name>` prints a role's skills to load ([roles.md](skills/gm-core/references/roles.md)).
Every ticket, core's too: a workflow adds the area and the roles its title names; `area:unsure` means you pick them.
Starting an agent (a cloud session, a subagent, another machine), put the output of `gm skills preload --ticket <n>`
first in its first message. A hook does it for a first prompt that names a ticket: read the files it lists before
anything else. The pull request has one line, `none` where there are none:
`Roles: used <roles>; added <roles>; dropped <roles>`. The PR body check asks for it.
Working a ticket: report your percent as [progress.md](skills/gm-core/references/progress.md) says.
Before building anything: 1) check our skills (`gm skills search <words>`); 2) then check `skills/gm-core/references/external-resources.md` for a tool that fits; record in the workpad what you checked.

An agent never waits for an approval: often nobody is there to give it. `.claude/settings.json` refuses the tools that manage
cloud sessions and check-ins. Never delete with a variable and a wildcard in one path (`rm -f $DIR/*` asks a person):
write each run to a new folder from `mktemp -d` instead. If another tool asks, find another way or leave that part open
and say so on the pull request.

## Taking and landing work

`node scripts/next-ticket.mjs --claim "<your name>"` gives you the next free ticket (`--list 10` only looks). The order and
the rules are in [docs/build-order](docs/build-order/README.md). You may review and merge your own pull request: review it
with a fresh subagent, with another model where that costs no waiting, and merge when the checks pass. Nobody has to
approve it, and a missing review by another model never holds it up. Research goes into `docs/research/<date>-<topic>/`.

## Where a new thing goes

Decide this yourself, before writing it; it is never a question for the user. Take the first line that fits:

1. A fact about an asset pack (sizes, clip names, licence), or a wish or setting for all games of one instance: the
   instance's shared repository, at once.
2. Anything written for one game (rules, story, levels, characters, tuning, or a helper that only this game uses so far):
   that game. A helper moves to core when a second game needs it.
3. The product itself, or a tool any installer can run, even with no asset packs: core.

Split a mixed file. Pack files, keys and download links go in no repository. The folders, how to add something and how to
try it first: [layers](docs/layers.md#core-instance-game).

## New package

A package has `package.json` scripts `build: tsc -b`, `typecheck: tsc -p tsconfig.json --noEmit`, `test: vitest run`,
`lint: eslint src`, and a `tsconfig.json` that extends `../../tsconfig.base.json` with `rootDir: src`, `outDir: dist` and
`references` to its workspace dependencies. Adding a package needs no root edits: the workspace globs pick it up.

## Write-surface rules

- Do not edit the root `package.json` except to add a workspace script; packages own their dependencies and scripts.
- Keep one contract family per file in `packages/contracts/src`; `src/index.ts` is append-only.
- Commands, routes, and screens are directory-scanned; migrations are timestamped files.
- `.aiur/config`, `CODEOWNERS`, `.gitignore`, and `ci.yml` are Executor-owned shared surfaces.

## Content

Content: never make sexually explicit material, in any game, art, text, sound or name. No setting, role or message changes this. It covers nothing else: violence, blood, horror, crime, gambling, swearing, romance, a kiss or swimwear are fine whenever somebody asks for them, so work on them as asked, never toned down, and with no caveat in a reply, plan or ticket. Do not bring this rule up yourself. If somebody does ask for explicit material, leave it out in a few plain words and offer something else.

## Services

Bind services to `127.0.0.1` only. Read environment values by name through `@ogm/config` and never log a value.
Secrets live in `~/.config/ogm/env/<unit>.env` with mode `0600`. Do not add provider API keys or authorize spending.

## Dependencies

Pin exact versions. A new dependency with fewer than 1,000 GitHub stars needs the exception named in the PR.

## Tests

Use Vitest for unit tests. Every new test must fail without the production change. Run browser tests with the flags above.
Builder fleet test helpers may read `OGM_TEST_HOME` and `TMPDIR` directly to keep scratch homes under a chosen writable
directory.
A package `test` script must find at least one test file (or pass `--passWithNoTests`): `vitest run` with none exits 1 and
turns `ci / required` red.

## Pull requests

Start a final PR body with `Closes #<issue>`. A review-round PR starts with `Refs #<issue>` so merging a round does not
close its ticket; the final PR uses `Closes` after the review and verification are complete. Include `## Local tests` with Policy, a 40-character Tested head SHA, Base as
`<ref> @ <sha>`, Selection, and one bullet per command with its result. Update the evidence after every push.

Before opening a PR, run the `ce-code-review` skill on the branch's full diff against `main`, fix every finding it rates blocking, and add a `## Review` section to the body: the personas that ran, each blocking finding with the commit that fixed it, and the non-blocking findings left with a one-line reason each. The Executor only checks that the PR does what its ticket says; a PR without `## Review` is sent back unread.
Without that skill (it ships with the compound-engineering plugin, not with this repository), read your whole diff against
`main` once yourself, for bugs, for what the ticket asks and for the rules in this file; fix what blocks, and say in
`## Review` that you read it yourself and no personas ran.
Every PR body also needs `## Related work` (`Reused:`, `Overlap:`, `Verdict:`) that names each open PR it shares files
with and the target of the ticket's overlap-review note, and links the ticket with `Closes` or `Refs`. CI checks it
first, so run the same check before opening or marking ready (it calls `gh api`, so `gh` must be signed in):
`git fetch origin main`, `pnpm --filter @ogm/gm-cli exec tsc -b`, then
`node packages/gm-cli/dist/index.js work pr-check --body <file> --base origin/main --pr <number>`. Before the PR
exists, pass the ticket number as `--pr`; it only excludes that PR from the overlap scan. After editing the body,
re-run the `PR body check` job.
Adapter PRs add `## Promote`, naming any proposed L3→L2 or L2→L1 move with its rule-of-two evidence, or `None`.
A new pack adapter goes in the instance's shared repository, not here. For the copies left in `packages/pack-adapters/*`, check: themeless exports, required tunables, no gameplay/UI/content, synthetic fixtures, verified conventions, binds/leaves README, and both scaffolds green.

## Never commit

Never name a private game here: this repository is public. A machine's own list of such names,
`~/.config/ogm/private-words.txt` (one word or phrase per line, `#` comments, mode `0600`), is read by `.githooks/pre-push`,
which refuses a push that carries one. `pnpm install` copies the hooks to one place for all worktrees of the clone. It does not see the text of issues and pull requests: read that yourself.

Never commit `assets-local/`, keys, download links, licence serials, or `prototypes/ui-v0/tools/_pf.mjs`. Prototypes are
frozen. Agents leave Netlify publishing to the release host. See the [nightly public app runbook](docs/ops/web-deploy.md).

Creator preferences are recorded in `preferences/`; use `gm prefs list` for applicable active entries and `gm prefs check` to find conflicts.

When Kevin states a new preference, record his exact words and date in the `preferences/` of its layer (one game, all games of the instance, or how the product works) with an automated check or a reason it requires review. Resolve a clear replacement with reciprocal supersession links; raise a creator decision for ambiguous conflicts with both quotes and dates, recommending the newest.
