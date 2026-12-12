# Importing a standalone external game

An operator can fork an approved source repository, pin its provenance and build it outside the instance monorepo.
This workflow prepares an import; it does not register, publish or list a game as supported. The source and any changes
stay in the fork. A successful build is not a rights decision, a play test or a claim that a capability works.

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

After preparing the fork's OGM manifest and daemon configuration, use `gm games register <slug> --repo <owner/repo>
--folder . --title <title> --checkout <new-checkout>` and the normal release checks. Registration and the existing
publisher have their own build and rights requirements; this recipe does not bypass them. The supported catalog and
second-instance proof are separate work.

## Games that require player-owned files

The `ownedData` manifest field describes a pack's accepted inputs, marker paths, optional edition hashes, and
read-only mount path. It carries metadata only. Keep original game files and extracts out of the source repository,
artifact, CI fixtures, asset library, and review media. The app stores a player's import on their device under their
signed-in account. A compatible marker identifies the data layout and does not establish a purchase or license.

The frame host can deliver files only to a reviewed adapter for the exact game and build selected by the app. The
private play path uses a pinned adapter and a dedicated port. A game-supplied manifest cannot grant access. Review
the full adapter and the executable dependencies it loads, including workers, before enabling a build. Test it with a
synthetic pack on the deployed app and game origins. Check that the redirected frame, another account, and a preview
receive no files, and that the session can end cleanly while the pack is being read.

Use the SDK's `mountOwnedData` in the Emscripten worker with its explicit WORKERFS backend. Keep the mount outside
every persistent filesystem and declare separate save roots. Run `assertOwnedDataSaveIsolation` before invoking the
adapter's allowlisted save export. Export only specific native save files and reject symlinks at each path component.
Verify that a saved game can be exported and restored with fresh owner-supplied files, and that the export, reports,
and network requests contain no original game data. [Emscripten filesystem reference](https://emscripten.org/docs/api_reference/Filesystem-API.html).

OpenRCT2 is the first candidate. Its original RollerCoaster Tycoon 2 data comes from the player. Playing it inside OGM
requires a reviewed, pinned browser build and checks for CSP, worker support, and save isolation. DevilutionX stays out
of the catalog under the current Sustainable Use License. [OpenRCT2 data requirements](https://docs.openrct2.io/en/latest/installing/getting-rct2.html),
[DevilutionX license](https://github.com/diasurgical/DevilutionX/blob/master/LICENSE.md).
