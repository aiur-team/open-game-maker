# External game release proof

The local integration test uses an original, asset-free fixture in a temporary Git repository. It registers the
repository root, records a source SHA and artifact digest, then sends the archive through the normal operator routes.
The Games catalogue, published-release endpoint, artifact grants, games host and release history use their normal
implementations. GitHub writes and the project-specific rights review use test doubles.

Run the proof in the core checkout with the locked dependencies installed.

```sh
pnpm --filter @gm/sdk build
pnpm --filter @ogm/api exec tsc -b
pnpm --filter @ogm/api exec vitest run test/operator/external-game-release.test.ts
```

The test checks that a mismatched SHA or digest cannot reuse a passing check, two verified builds become playable,
an update with missing credits reports its reason and keeps serving the previous build, and rollback appends a
release that serves the first build's unchanged bytes.

This fixture does not prove catalog reuse on another instance. For that acceptance, use the
[second-host proof](external-game-second-host-proof.md) with a real supported entry.

## Executor host verification

The standalone flow records a candidate against the registered game, its dedicated repository and checkout,
daemon port, PR head and main base. It follows the head check and merge-then-publish order in the affected-games
`og-local-ci.sh`, `og-batch.sh` and `og-merge.sh` fixtures. On the isolated NUC, wire `ops/executor/standalone-ci.mjs`
into the installed `executor/og-local-ci.sh` and `executor/og-publish.sh`. Use a listed and already released fixture
whose slug does not start with `qa-`, so the release-health worker checks it. The repository fixtures use public inputs.

The host needs Node 24, built `@ogm/gm-cli` and `@ogm/gm-verify`, their installed esbuild and Playwright dependencies,
cached Chromium and WebKit with their system libraries, `ops/bin/ogm-publish`, the installed Executor directory,
and `ops/patches/og-publish-{scope,sha,slots}.sh`. It also needs a trusted `codex` sandbox, `unshare`, `ip`, pnpm,
and a preseeded offline dependency cache for the exact lockfile, owned by the host account with mode `0700`.
Use `~/.config/ogm/pnpm-ci-store/<repo-hash>/<slug>` for the pnpm seed or
`~/.config/ogm/npm-cache/<repo-hash>/<slug>` for a standalone npm recipe. The game must provide typecheck, lint,
build and test scripts. The check and bound publish copy the same seed into separate disposable directories,
so game scripts cannot modify the shared cache. One host-wide CI slot serializes the checks. Each gate runs in a
systemd scope with 4 GiB memory, 512 tasks and a 30-minute runtime limit.
The local gates run offline with public fixture inputs and receive no GitHub or API credentials.

Configure the tailnet preview app and games origins in the existing `api.env`. Verify the authorized QA sessions in
`qa.env` for `gm qa play-check` and `qa-health-player.env` or `qa-health-player-<game-id>.env` for game health, plus a
writable Executor attention destination. Use the existing [QA setup](runbook.md#sign-a-qa-account-in) and
[release-health setup](runbook.md#check-every-game-plays-on-prod).

For a `source: "blob"` lock entry, the operator independently authorizes each digest and its exact licence and rights.
Store the grant outside the game repository at
`~/.config/ogm/blob-grants/<sha256-lowercase-owner/repo>/<game-id>.json`: the directory and its repo-hash child must be
host-owned with mode `0700`, and the regular, unlinked file must be host-owned with mode `0600`. For example, after
replacing the illustrative digest and rights with the operator's reviewed values:

```json
{
  "version": 1,
  "gameId": "g_fixture",
  "slug": "fixture-game",
  "repo": "example/fixture-game",
  "blobs": [
    {
      "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "license": "CC0-1.0",
      "rights": { "uses": ["in-game"], "audience": "public", "redistribution": "free", "attribution": null }
    }
  ]
}
```

Hash the lowercase `owner/repo` string without a newline. Include companion file hashes separately. The registered
blob store must contain the authorized bytes. The Executor pre-merge policy check and the publisher check each grant
against the game's lock, and the Executor stages only the verified inputs into disposable build directories. A lock
entry alone is not a grant. Keep grant files, credentials, and private bytes off the repository and out of fixture CI.
Standalone preview and daemon hook builds still reject shared blobs without their own authorization path.

### Files that keep a game private

An imported game can ship art without a stated licence, map data with street addresses, or a copy of a free library file.
The publish checks refuse all three. The host can let exact files of one private standalone game past one of these
refusals each. Add them as `files` to the same grant file; its `blobs` can be empty:

```json
"files": [
  {
    "path": "game/data/example-places.lua",
    "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "allow": "street-address",
    "basis": "owner-shared game, private play"
  }
]
```

| `allow` | What it lifts for that file |
| --- | --- |
| `private-rights` | The refusal of files whose lock entry forbids redistribution |
| `street-address` | Street addresses only. Emails, phone numbers and profile names in the file are still refused |
| `library-copy` | The refusal of library bytes, if every library card that names them offers them for free redistribution |

`path` starts at the repository root, and `sha256` is the hash of the file's bytes. A changed or moved file needs a new
entry, and a file that needs two kinds needs two entries. Library ids, blocked hashes, wrong hashes and widened rights
stay refused with any grant.

`basis` says why the host may allow the file. Give the real reason, for example that the owner shared the game, that it
stays private or that no licence is stated, and never claim a licence that isn't there. A grant file with an entry
without a basis can't be used. No check, refusal or build gets to see the basis.

A grant counts only while the instance's `OGM_INSTANCE_AUDIENCE` is `private`, the game is unlisted and alone in a private
repository, and the game's asset lock says `"audience": "private"`. Otherwise the checks answer as they do without one.
Nothing in the game's repository can grant anything.

The pull request check, `gm publish --check`, `gm publish` and the release gate read the grant file and the file's bytes
again each time, so a revoked grant counts at once. A refusal names the file and the missing kind of grant. A grant that
changes while `gm publish` builds stops the publish. `gm build assets` inside the publish sandbox runs the game's own
pinned version, which refuses granted files if it is older than this feature. Preview and job builds of the game read no
grants: they still refuse a library copy, and `gm build assets` in them refuses files that forbid redistribution.
Changes to the asset lock made in the app read none either, so they stay refused while the lock lists such files.

### Old files that may go along with a copy

A copy of a game with its own repository gets the original's history if the check of that history finds nothing. Whoever
runs the host can list old files they have looked at, such as a library with its authors' addresses, in
`~/.config/ogm/reviewed-history/<game-id>.json`, with the same owner and modes as a grant file:

```json
{
  "version": 1,
  "gameId": "g_fixture",
  "files": [
    {
      "path": "lib/example.patch",
      "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "basis": "contact line of the published patch's author"
    }
  ]
}
```

It lifts personal data and random strings in exactly these bytes at this path. A key or an asset that may not be passed on
still counts. The list belongs to one game, so a copy of the copy is checked without it. It is no grant: releases don't
read it, and it doesn't keep a game private.

Add the grants before the pull request opens: a posted check, passed or refused, is final for that head.

Granted files must not leave the game, so the host refuses to:

- list the game, or publish, restore or serve a build that may hold granted files while it is listed;
- export it with `gm export`, `gm export html` or `gm check assets --export`, or add a Mini export in `gm publish`;
- let the commit service's `set_visibility` operation make it public, even after the files are gone, because the
  repository's history still holds them. Copy the cleaned files to a new repository and register that as a new game.

Emptying or deleting the grant file doesn't lift this. The API remembers each game that ever had file grants in its
`app_meta` table, under `host-file-grants:<game-id>`. It writes that when the commit service polls it, and when
`gm publish` uploads a build made with grants. `gm publish` records with every standalone build whether the host granted
the game files; only the host's publisher can write that record. For a game with that mark, a build without a readable
"no" counts as one that may hold granted files. The mark belongs to that game id, so never register the same repository
again as a new game: it would start without the mark.

To list or export the game, remove the files from the repository and from the grant file. `gm publish --check` then
names any that are left; with the release gate off, `gm publish` itself does not look for street addresses. Run
`gm publish`, and list or export the game after that. Such a game keeps publishing with `gm publish`: a listed one
refuses builds from its own jobs, because they carry no record. A grant file that cannot be read counts as a grant until
it is repaired.

An export from a folder without a GitHub origin can't be matched to a game, so the host refuses it while it grants files
to any game.

On another computer, `gm export` can't see this host's grants or its registry. It still refuses every asset whose lock
entry says `redistribution: none`. It can't tell that a file holds a street address, or that an asset with `in-build`
rights was granted.

### Vendored core packages

A rendered standalone game commits core's packages as archives under `vendor/core/`. The game's own hashes prove
nothing about them, so the host builds the same core commit itself and records the result:

```sh
gm games core-pin --checkout <checkout> --sha <game-commit>
```

The command takes only the commit id and package names from the game's `vendor/core.json` (`ogm/vendor/core.json` for an
overlay). It refuses a commit that is not on core main, builds the rest in a disposable clone, and writes
`~/.config/ogm/core-pins/<sha256-of-vendor/core.json>.json`. The directory is host-owned with mode `0700` and the file
with mode `0600`. It exits 1 when the game's committed files differ from the build. It needs GitHub, the npm registry
and about 1.5 GB of free space for a minute or two. One record serves every game with the same pin.

The pull request check, `gm publish --check` and the release gate accept `vendor/core.json` and `vendor/core/` only when
every path, file mode and byte equals a record. Every package in the game's lockfile must also match the npm registry or
a recorded archive. Packages of the instance's own shared repository work the same way in `vendor/instance/`, recorded by
[`gm games instance-pin`](../reference/cli.md#shared-packages-of-an-instance). Any other archive, extra file or unconfirmed digest is refused.

Record the pin before opening the pull request. A refused check is final for that head, so a pin recorded later needs a
new commit. An unreadable record or an npm outage gives no verdict, and the check runs again.

### First publish of an overlay game

The Executor flow below needs a game that is already registered and released. Publish an overlay game the first time in
this order:

1. Render `ogm/` from a commit on core main and commit it to the game repository's main branch, together with
   `.github/workflows/ogm.yml`. The pull request check refuses `.github` changes, so the workflow has to be there before
   the game is registered.
2. `gm games core-pin --checkout <checkout> --sha <game-commit>`
3. In `<checkout>/ogm`, run `pnpm install --frozen-lockfile --ignore-workspace` once. Publishing installs offline from
   the host's pnpm store.
4. In `<checkout>/ogm`, run `gm check`.
5. `gm games register <slug> --repo <owner/repo> --folder . --title <title> --checkout <checkout> --visibility private`
6. `gm publish <slug> --check --sha <game-commit> --checkout <checkout> --repo-visibility <public|private>`
7. `gm publish <slug> --sha <game-commit> --checkout <checkout>`

For a later core bump, run step 2 on the bump commit before its pull request opens. The Executor runs an overlay game's
scripts in `ogm/`; git identity, pinned upstream files and the release policy still cover the whole repository.

### Check and release a candidate

Use the registered canonical checkout path and its daemon port. Save the currently serving build and release IDs
before checking the fixture PR. The check logs the full `head` and `base` before the root gates and saves both in the
passing receipt. It tests the merge of those commits in a detached worktree, checks the release policy before executing
game code, and runs frozen offline install, typecheck, lint, build, tests and the same phone and tablet boot verifier
used by `gm check boot`, then rechecks the ready PR and source. Game scripts only see staged inputs and their own
disposable working directories. The trusted ready-check runtime is staged separately from the masked core checkout.
Receipts and locks live under
`~/.local/state/ogm/standalone/<repo-hash>/<head>/<base>/` and contain no private bytes.

Deploy the matching API and CLI before installing this flow. Enable the existing release-health and artifact release
gates on the isolated host. Check a ready fixture PR, confirm that main still matches its recorded base, and use a
two-parent merge commit with the recorded head. If either SHA moves, rerun the check before merging.

```sh
node ops/executor/standalone-ci.mjs check --slug <slug> --repo <owner/repo> --checkout <checkout> --port <port> --pr <number>
test "$(gh api 'repos/<owner/repo>/branches/main' --jq .commit.sha)" = '<base>' &&
  gh pr merge <number> -R '<owner/repo>' --merge --match-head-commit '<head>'
node ops/executor/standalone-ci.mjs release --slug <slug> --repo <owner/repo> --checkout <checkout> --port <port> --pr <number> --head <head> --base <base> --executor <installed-executor-dir>
node ops/executor/standalone-ci.mjs qa --slug <slug> --repo <owner/repo> --checkout <checkout> --port <port> --pr <number> --head <head> --base <base>
```

Release verifies the PR's actual merge commit is on main and has the tested tree, takes the installed publisher's
game and slot locks, and passes that exact SHA and checkout to `gm publish`. The API also checks the registered binding
while filing the publish job, preventing a repository rebind while the publish or its release check is pending.
An intent receipt keyed by game and merged SHA prevents a duplicate publish. A wrapper preflight failure can be
retried after correcting its cause. If the publisher reports a pending build, rerun the release command after it
settles to reconcile its recorded artifact and build without submitting again. If it stopped without a receipt,
reconcile the build and release on the host before any retry. The QA step runs `ops/bin/ogm-qa-release-health`, the
targeted `ops/bin/ogm-qa-game-health` check and `gm qa play-check`. If the global sweep has pending work, the targeted
check still needs fresh iPhone and Android passes for the same game and serving build. Save the installed entry
point paths, cache and blob prerequisites, verified head and base, merge SHA, game ID, artifact digest, build ID,
release ID and the passing QA receipt in the host handoff. Confirm there is one build and one release for that merge.
Run `check` against a second fixture PR with a deliberately failing build. Leave it unmerged and confirm the first
release still opens from its Games tile with the same build ID after refresh.

Use a disposable, authorized standalone fork and an isolated instance. Capture the fork URL, full source commits,
shim release, SDK version, recipe and credit or licence evidence for that fixture. Keep both verified artifacts until
the exercise is complete.

1. Register the fork with `gm games register <slug> --repo <owner/repo> --folder . --title <title> --checkout <checkout>`.
   Build the first exact commit with `gm publish <slug> --sha <commit> --checkout <checkout>` and publish it through
   the game's release flow if it stages as a private game. Record its build, release and Git tag. Open it from a
   permitted account's Games tile and run the relevant `gm qa play-check` journey.
2. Repeat for a separate verified source pin. Record which build the Games tile opens. Then try a fixture update
   with a deliberate candidate-gate failure, such as missing credits. Capture the refusal and verify the previous
   release still opens, including after refreshing the Games tile.
3. Preview rollback to the first release and confirm it in the disposable fork. Check that the new release points to
   the first build, the earlier release records and artifacts are still present, and the restored build opens from
   Games. Record the new release, restored source commit and the real-device check results separately.
