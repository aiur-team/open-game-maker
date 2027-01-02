# Importing a standalone external game

An operator can plan an external game from a GitHub source URL and apply the reviewed plan on the isolated import host.
Each imported game gets a dedicated private repository and a private root registration. The recipe-based fork workflow
is also available below.

## Import by name

`GET /api/v1/admin/games/import/search?q=<words, owner/name or GitHub link>` finds public repositories on GitHub, and
`POST /api/v1/admin/games/import/repository` with `{"repository":"<owner>/<name>"}` imports one. `title` and `ownerId` are
optional; only an admin can name another owner. Whoever may register a game's repository may use both. One person can
start 10 new imports an hour.

The commit service copies the default branch with its history into a new private repository in the instance's account,
with GitHub Actions turned off, and invites the agent account (`OGM_BUILDER_BOT_LOGIN`) with write access. The API then
accepts the invitation as that account. It is a copy and no GitHub fork: the App can only fork from accounts it is
installed on, and a fork of a public repository is public. Files in Git LFS and submodules are not copied. The game has
no build until an agent has adapted it.

One original is copied at a time, and a copy stops when more than 1 GB arrives. The answer's `state` is `ready`, or
`copying` with status 202 when the copy takes longer than 3 minutes or another request is already making it. The copy
goes on without the request. Repeating the request never makes a second game: during a copy it answers `copying` again,
and after one that is done or stopped it returns or finishes the same game. If a copy failed after its request had
ended, the next repeat within 10 minutes says so, and the one after that starts again. Repeats don't count as new
imports.
Nothing is made for a repository that is missing, empty or too large. If the original only turns out so during the
copy, the answer is `repository_not_importable` and the unfinished game stays until its owner deletes it.

The App must be installed on **all repositories** of the account, or it cannot reach the copy it just made. It needs
**Administration**, **Contents** and **Workflows**, each read and write. A personal account also needs
`OGM_REPOSITORY_CREATE_TOKEN`, which makes the repository and invites the agent account. In the answer, `agentAccess`
says `ok`, `missing` or `unknown`.

If the organization has Actions locked off and GitHub refuses the repository's own switch, allowing Actions for the
organization later lets an imported repository's workflows run.

## Plan a private import

```sh
gm games import https://github.com/example/game --slug example-game --title "Example Game" --dry-run --json
gm games import --apply <plan-id> --rights <rights.json> --host <host.json> --json
gm games import --resume <run-id> --host <host.json> --json
gm games import-status --run <run-id> --json
```

For a run admitted by the [admin import API](../research/2621.md), use its ID on the isolated Executor host.

```sh
gm games import --resume <run-id> --from-api --json
gm games import --resume <run-id> --from-api --rights <rights.json> --host <host.json> --json
```

The command uses the existing loopback API port and internal credential from the Executor's API environment. It
claims the current run revision, saves the inspected plan privately, and posts stage receipts as work proceeds.
Read the plan evidence in the protected `api/<run-id>.json` record under the import state directory. Reuse that
directory on each resume so the worker can reconcile a previous write and reuse its verified receipts.

A local status read for an API-admitted run uses
`gm games import-status --run <run-id> --state-dir <import-state-dir>/api --json`. The default import state
directory is `~/.local/state/ogm/imports`.

A cancellation request fences new progress. The current stage can stop or reconcile its result before a worker
acknowledges cancellation. A lease or revision conflict stops the worker at its next checkpoint. Keep the local
record and any completed artifacts for reconciliation. The admin API returns the sanitized status and game ID.

Planning reads the advertised Git SHA and bounded tracked metadata. It saves a private local record under
`~/.local/state/ogm/imports`. Use `--state-dir <directory>` consistently to select another operator-only state
directory. The dry run reports the install and build commands, artifact path, plan digest, evidence and blockers. It
does not create a GitHub repository, execute source or change the game registry. An explicit pin can be supplied as
`https://github.com/example/game/tree/<full-sha>`. Conflicting lockfiles, ambiguous project roots and unrecognized build
outputs require recipe input before a standalone import can proceed.

Save the rights approval as an operator-owned `0600` JSON file. Use the plan's exact `planDigest` and `evidence` map
of tracked relative paths to SHA-256 values. Include the complete reviewed scope and add hashes for any other tracked
rights evidence. Review the pinned source and its reachable Git history because the destination preserves that
history. The approval binds the reviewed source to private draft use.

```json
{
  "planDigest": "<plan digest>",
  "distribution": "private",
  "reviewed": { "source": true, "history": true, "assets": true, "dependencies": true, "attribution": true },
  "evidence": {
    "LICENSE": "<SHA-256>",
    "package.json": "<SHA-256>",
    "pnpm-lock.yaml": "<SHA-256>"
  }
}
```

The apply and resume paths recheck the pinned revision and evidence. Before proceeding, run the host stages with the
authorized GitHub and loopback API credentials on the isolated Executor host. Keep the host descriptor in an
operator-owned `0600` file. Add sections as the host becomes ready. Use absolute host paths in this local file.

- Set `planDigest` to the dry-run digest. Provisioning uses the authorized destination account and creates a private
  repository with an import identity once the candidate setup and core pin are available. The original commit is
  preserved as a parent of the candidate.
- Set `candidate` with `coreRoot`, `coreRevision`, `adapter` and the reserved daemon `port`. The adapter directory
  holds the reviewed `package.json`, `pnpm-lock.yaml`, `gm.manifest.json`, `index.html`, `vite.config.ts`,
  `src/main.ts` and `src/adapter.ts`. Prepare the adapter using the pinned
  [external game scaffold](external-game-adapter.md). Import retains the original under `upstream/source/` and uses
  the standalone template and its core-package pinning to assemble the root. The initial push uses an empty branch
  lease and requires GitHub Actions to be disabled.
- Set `checkout` to the isolated clone of the candidate at its verified SHA. Set `build.sandboxBinary` to the installed
  Linux sandbox binary and stage the offline inputs with `build.toolchains`, `build.corepackCache`,
  `build.pnpmStore` or `build.npmCache` as required. Run the build against the clean checkout before staging daemon
  configuration.
- Set `conformance.conformanceToolchain` to the staged SDK runner directory containing `bin/gm-sdk` and
  `conformance.browserCache` to the matching browser cache. The host needs an isolated loopback namespace so the
  conformance runner can start its own HTTP server. Set `conformance.softwareGl` when the host uses SwiftShader.
- After build and conformance, stage the actual ignored `.aiur/config` with the reserved port in the isolated checkout.
  Resume to register a private draft. Registration uses the root path and create-only mode. Check Play signed in as
  the authorized owner. Then add `play` with the registered `gameId`, GitHub `repositoryId`, candidate `revision`,
  `artifactDigest`, `visibility: "private"`, `outcome: "passed"` and `evidenceDigest` from the private Play check.
  Copy the artifact digest from the build entry in `receipts`. Use the run's status command above or the admin
  progress endpoint for an API-admitted run.
  Resume once more to finish the run.

A lost write response leaves its intent in the run record. Resume reads the private repository, candidate branch or
registry to reconcile that exact identity. If the result remains unknown or collides with existing data, status
reports the blocker and preserves the existing repository and registration. The run reports stage receipts and
digests. Host paths, command output and credentials stay on the host.

Use the existing [release workflow](../ops/external-game-release-proof.md) for publication and the
[supported catalog workflow](supported-games.md) for a catalog candidate.

## Overlay-based forks

For a fork that preserves the upstream project layout, call `renderStandaloneTemplate` from `@ogm/game-repo-template`
with `layout: "overlay"` and `upstream: { repository, revision, path, license, files }`. `files` maps every path below
the upstream game directory to its SHA-256 digest, and `revision` is the complete upstream commit SHA.
The generated OGM package, manifest, assets lock, inventory, source pin and adapter live in `ogm/`. The OGM CI
workflow runs its package commands from `ogm/`. Keep the upstream files in place and pin their repository-relative
paths and SHA-256 values in `ogm/source.json`. Vendored lock paths remain relative to the repository root.

Install and build using the locked toolchain from `ogm/`. Register the fork with `gm games register <slug> --folder .`
and the usual repository, title and checkout flags. The installed daemon configuration remains at the repository root. Keep that host-local file untracked with the
checkout’s local Git exclusions if the upstream ignore file does not cover it.
`gm check`, `gm build assets` and `gm publish <slug> --sha <commit> --checkout <checkout>` resolve the overlay's metadata;
the registration and commit boundary still cover the entire repository. `gm run`, `gm live-build`, `gm verify profile`,
`gm qa`, `gm look` and `gm images compose` work on the overlay from anywhere in the fork: default output goes to
`ogm/shots/`, while live builds and queued captures stay in the root `.gm/`, where the host reads them. The `gm assets`
lock commands and `gm sprite-forge receipt` and `handoff` also work from anywhere in the fork: they write the lock,
inventory and `CREDITS.md` in `ogm/`, record repository-relative paths, and never move an upstream file into the blob
store. The decision and feedback ledgers live in `ogm/design/`, and `gm decisions` uses `ogm/docs/`. `gm assets allow`
and `scope` do not support an overlay yet. Verify publication on the private preview
using the standalone exact-commit proof in [#2698](https://github.com/its-everdred/open-game-maker/issues/2698).
Pin a commit that is on core main: the host must [record its own build of that core](../ops/external-game-release-proof.md#vendored-core-packages)
before the release gate accepts the rendered archives. Leave `vendor/core.json` and `vendor/core/` exactly as rendered.
If the publish checks refuse files that a private game's original project ships, its host can
[let exact files through](../ops/external-game-release-proof.md#files-that-keep-a-game-private).

## Recipe-based fork workflow

The fork workflow prepares a reviewed pinned build. Registration, publication and catalog entry are separate operations.

## Before starting

Select a game whose source and asset rights have been reviewed. Review the exact upstream revision, adapter, license
files, every command and its dependencies. Treat source code, package install scripts and recipes as executable code:
run the build only in an isolated, disposable environment without secrets, access to valuable files, or unnecessary
network access. The command requires the `codex sandbox` runner: it disables network access, hides the host home and
the checkout's Git metadata, and limits writes to the checkout. It also removes tokens from the child environment.
Use an isolated host as well: the sandbox is not a substitute for protecting secrets or untrusted files outside the
host home. It does not apply an adapter automatically: the adapter and its evidence must already be committed before
the build. Supply the pinned toolchain and any offline dependency cache before running the recipe; install steps cannot
download packages while the sandbox is active. Choose a trusted, already-installed native Linux Codex binary for
`--sandbox`; do not point it at a shell wrapper that installs or downloads the runner.

Save a local, operator-reviewed JSON recipe. All revisions are full lowercase Git commit SHAs, and the SHA-256 values
are hashes of the raw tracked evidence files at the fork commit that is built. The adapter revision identifies the
adapter source; its committed lockfile or patch record must include that full revision. The tool verifies the
evidence file's bytes and the name, version and revision written in it, but cannot prove that the build actually uses that adapter or
that an operator's license and capability claims are correct.
Use `unknown` for capabilities that have not been verified on the target devices.

```json
{
  "version": 1,
  "upstream": { "repository": "example/game", "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
  "engine": { "name": "Example", "version": "1.0", "toolchain": "Node 24.0.0" },
  "adapter": {
    "name": "example-adapter",
    "version": "1.0.0",
    "revision": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "evidence": { "path": "adapter.lock", "sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc" }
  },
  "licenses": [
    {
      "path": "LICENSE",
      "sha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "description": "source license; check asset licenses separately"
    }
  ],
  "capabilities": [{ "name": "pause", "status": "unknown", "evidence": "not tested" }],
  "build": {
    "install": [{ "command": "pnpm", "args": ["install", "--frozen-lockfile"] }],
    "build": [{ "command": "pnpm", "args": ["build"] }],
    "artifact": "dist"
  }
}
```

The adapter evidence file is a tracked JSON object with matching top-level `name`, `version`, and `revision` fields;
it may include additional fields such as patch or package-lock details. For the example above, those fields are:

```json
{ "name": "example-adapter", "version": "1.0.0", "revision": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
```

`install` and `build` are non-empty arrays of executable/argument arrays, run in order at the repository root without
an implicit shell. Use the upstream project's package manager and a pinned toolchain, and include all license evidence
needed for the source and assets. Paths must be relative within the checkout, without `.` or `..` components; evidence
must be a tracked regular file, not a symlink. The output must be a file or directory at the recipe's artifact path.

## Fork, build and inspect

```sh
gm games import --recipe <recipe.json> --owner <github-owner> --checkout <new-checkout> [--name <fork-name>]
gm games import-build --checkout <new-checkout> --sandbox <native-codex-binary> --toolchain <toolchain-dir> --corepack-cache <offline-corepack-dir> --pnpm-store <offline-pnpm-store>
gm games import-status --checkout <new-checkout> --json
```

For a release from the [supported-games catalog](supported-games.md), use its authenticated catalog export and the
operator-reviewed recipe at the listed commit and path. Save the exact bytes to a new file with the
[catalog recipe extraction command](supported-games.md#supported-external-games-catalog). Pass all three selection
flags:

```sh
gm games import --catalog <catalog.json> --entry <game-id> --release <release-version> \
  --recipe <recipe.json> --owner <github-owner> --checkout <new-checkout>
```

The importer requires the recipe's SHA-256 and GitHub upstream repository and revision to match that release before
creating or reusing a fork. The selected recipe still goes through the normal review, build and evidence checks.
Review the listed shim release and patches before committing the recipe's integration to the new fork. Apply and
verify those changes in the fork before calling `import-build`.

`--toolchain` is repeatable; each selected directory is copied into temporary sandbox storage and its `bin` directory
is added to `PATH`. `--corepack-cache`, `--pnpm-store`, and `--npm-cache` are optional copies of pre-populated offline
caches; omit them when the recipe does not need them. Copies are discarded after the build and do not update the host's caches.
Select narrow directories containing only trusted tools or caches, never a home directory or credentials. Commands
must resolve to the staged toolchain or system binaries accessible in the sandbox.

Forking uses the signed-in GitHub account and an invocation-scoped GitHub CLI credential helper for HTTPS Git transport,
creates or reuses its fork under the requested owner, checks the fork's
parent and clones it into a new path outside any existing Git repository. Pass `--name` to create or reuse a fork
whose repository name differs from the upstream name. The upstream revision must be reachable
from an advertised branch or tag of both the original upstream and the fork. GitHub API requests explicitly use
github.com. The checkout starts detached at that revision so the operator can create a branch and commit the adapter
or other original-source changes before building. The record retains the fork's initial remote head and the exact
local commit used for the build. Push the chosen branch before registering or publishing it.

The build refuses a dirty checkout, ignored local files or directories outside the output, a changed origin, mismatched
tracked evidence and an existing artifact path. Submodules and checkout filters, including Git LFS, are not supported:
use a self-contained source tree. Install
and build commands run sequentially in a private checkout of the selected commit, with a limited environment and the
original checkout blocked from the sandbox. Generated dependencies stay in that temporary checkout; only the verified
artifact is copied back. The sandbox must start for each step or the build fails. Their process group is stopped before
the import lock is released, including on SIGINT or SIGTERM; a step leaving processes behind fails. The build refuses
success if commands change the snapshot, leave uncommitted files outside the declared output, fail, or produce an empty,
missing or symlinked artifact.
A failed attempt retains a `failed` status and the last successful source and artifact identity, if any; inspect it and
remove any output from that attempt before retrying. Failures identify the install/build step and whether it timed out,
could not start or exited unsuccessfully; command output is not retained. A transient provenance-check failure leaves
status `verifying` and records the failed verification stage. Repeating the same import command resumes a matching,
unchanged checkout. If cloning failed before the record was
written, inspect the partial checkout before moving it aside or removing it and retrying. A lock prevents concurrent
verification and builds. If a process is interrupted and leaves `.git/ogm-import.lock`, first confirm no import or
build is still running before removing that lock.

The import record is local to the checkout at `.git/ogm-import.json`, with mode `0600`; it is not committed or copied
by Git. Export `gm games import-status --checkout <new-checkout> --json` to the operator's protected evidence store
when the record must survive a fresh clone. It contains the recipe, upstream revision, initial and built fork heads,
adapter and license evidence, capability claims, latest attempt and artifact digest, and the last successful build.
For a built record, the command reports `freshness: current` only while the source commit, working tree, ignored inputs,
origin and artifact still match; otherwise it reports `stale`. `sha256-tree-v2` traverses directories depth-first, sorting
each directory's entries by name in JavaScript code-unit order. A directory contributes `d:`, its UTF-8 path length,
`:`, its path, `:`, its decimal permission mask, and `:`. A file contributes `f:`, its path length, `:`, its
path, `:`, its byte length, `:`, its decimal permission mask, `:`, and its raw bytes. The root uses `.` as its
relative path. Older `sha256-tree-v1` records remain readable but are stale until rebuilt.
The digest identifies the output, but does not establish a reproducible build: use a fresh isolated checkout and compare
independent builds when reproducibility is required.

### Source and updates in Games

An owner can open **Source & updates** from an imported game's settings cog. It shows the recorded fork and upstream;
the browser build and adapter coverage remain **Not checked** until there is evidence for those claims. The app checks
for a newer GitHub default-branch commit when this page opens, and once a day on the server. It reads the import recipe from the registered game's remote
main branch and checks both repository IDs against the import receipt before comparing the declared pin with upstream
history. It does not verify that the vendored files match that pin.

A private original is read as the GitHub App, if the App is installed on the account that owns it and may read that
repository. It is read only for a game whose owner is the instance's owner or has connected that GitHub account; access
that someone else gave the App does not count. Without access the page says that the original can't be read and what to do.
The original's name is shown to the instance's owner and to a game's owner who passes this rule; everyone else who may open
the page sees it only when the check finds the original public. When the original's history was rewritten and no longer
holds the pinned revision, the update is unknown and earlier notices end.

A missing receipt or recipe, an identity mismatch, an unreachable upstream, or divergent history leaves the update
unknown or shows a check failure. Older local import records identify their source as unverified. Successful checks are cached for 15 minutes, with repository identity, the game's main
revision and the original's visibility rechecked before a cached result is shown. Update checks are rate limited.

The daily check needs no agent and no model. It takes one game every 21 minutes, so up to 68 games a day, and compares only
games with an import receipt. The game's owner gets one notice for each new revision, with the number of new commits and the
latest commit's first line. The notice offers the same two choices as the page. An unclear answer is never an update.

**Later** is saved for that account on the server and keeps quiet until the next revision. **Integrate with an agent** sends a request describing the
specific revisions to the agent and opens its chat for the response. It requests a fresh rights approval for the new pin
before copying source. The job and review flow decide the outcome, and a completed job alone does not prove that a new source
pin was integrated. When the same pin pair is still shown after a finished job, review the previous conversation and
the remote source before choosing the explicit retry; the app cannot confirm that vendored files match the declared pin.

After preparing the fork's OGM manifest and daemon configuration, use `gm games register <slug> --repo <owner/repo>
--folder . --title <title> --checkout <new-checkout>` and the normal release checks. Registration and the existing
publisher have their own build and rights requirements; this recipe does not bypass them. The supported catalog and
second-instance proof are described in the [supported-games catalog reference](supported-games.md).

## Games that require player-owned files

Keep original game files and extracts out of the source repository, artifact, CI fixtures, asset library, and review
media. The app stores each import on the player's device. Before supporting a data-backed game, follow the adapter and
verification requirements in [player-owned game data](owned-game-data.md).

## Emscripten browser artifacts

Use the single-thread profile for ordinary embedded play. Pin the port checkout and its data in the import recipe.
[`packages/sdk/scripts/build-browser-wasm.mjs`](../../packages/sdk/scripts/build-browser-wasm.mjs) links trusted
C or C++ sources, objects or static archives using Emscripten 5.0.4. The script requires the named compiler release
from [emsdk](https://github.com/emscripten-core/emsdk/tree/5.0.4) and takes a fresh output directory.

```sh
node <core>/packages/sdk/scripts/build-browser-wasm.mjs --out <runtime-dir> <port-source>
node <core>/packages/sdk/scripts/build-browser-wasm.mjs --out <threaded-runtime-dir> --threads <port-source>
```

Use `--data <path>` to preload a build-controlled file or tree at `/game-data` in MEMFS. Stage the generated
`engine.mjs` (single-thread) or `engine.js` (threaded), `engine.wasm` and any `engine.data` beside one another, with the `.br` sidecars on disk. The games host
negotiates Brotli at the original URLs. Copy the generated `wasm-runtime.json` into `gm.manifest.json` as `wasmRuntime`.
Add `webgl` or `webgl2` when the port uses that renderer. The generated block tracks the SIMD, bulk-memory and thread
link flags. Keep the engine script and WASM fetch behind the SDK preflight. The single-thread ES module exports its
factory. The threaded profile provides `globalThis.OgmWasmEngine` after loading its classic script. Each factory
initializes the engine without running main. Call `module.callMain(args)` after the port's host hooks are installed.
Keep the compiled script as a staged file so the factory loads its sidecars from the same directory. Pass
`locateFile` to the factory if the build puts sidecars elsewhere.

The recipe disables dynamic code execution. An opaque draft frame cannot start a worker directly from the build URL.
The threaded profile rewrites the pinned compiler's default pthread startup to use a classic Blob worker that imports
the staged `engine.js` with `importScripts`. Keep the default factory worker entry and a pool of two concurrent
pthread workers for this profile. Emscripten 5.0.4 rejects its `CROSS_ORIGIN` setting with `DYNAMIC_EXECUTION=0`.
The ordinary profile can also use application-managed workers. Start a dedicated Blob worker that imports a
build-controlled staged module, terminate it on disposal, and revoke any object URLs the shim created. CSP continues
to allow Blob workers and same-origin scripts. [Emscripten pthreads](https://emscripten.org/docs/porting/pthreads.html)

Threaded play can reload the `/g/<slug>` document once into a separate browser isolation context. The host opts that
frame in to the same embedder policy and preserves the frame sandbox even on signed draft URLs. The SDK checks the
frame's actual isolation and WebAssembly atomics before mounting. Browsers, editor embeds and hosts where isolation
cannot be established see the existing compatibility message. Keep a separate single-thread build when the game
needs to support those contexts.

For a long engine startup, call `beginWasmStartup(runtime)` from `@gm/sdk/shim-core` after headless SDK boot. Forward
engine errors to `fail(error)` and call `finish()` on the first rendered frame and on disposal. It refreshes the host's
loading timer for up to two minutes and recognizes common browser and Emscripten memory allocation failures. Test
pause, resume and exit against the actual upstream worker, simulation and audio behavior. Removing the game frame
ends the dedicated workers it owns.
