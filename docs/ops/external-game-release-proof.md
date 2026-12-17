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

The checked-in standalone flow records a candidate against the registered game, its dedicated repository and checkout,
daemon port, PR head and main base. The Executor installs and invokes it on the host after this change merges; the test
fixtures do not publish a real game or use private inputs. Use a released, eligible fixture whose slug does not start
with `qa-`, so the release-health worker checks it.

The host needs Node 24, built `@ogm/gm-cli` and `@ogm/gm-verify` packages, their installed esbuild and Playwright
dependencies, a cached Chromium, the existing `ops/bin/ogm-publish`, the installed executor directory and
`ops/patches/og-publish-{scope,sha,slots}.sh`. It also needs a trusted `codex` sandbox, `unshare`, `ip`, pnpm, and
a preseeded offline dependency cache for the exact lockfile, owned by the host account with mode `0700`. The pnpm seed
is `~/.config/ogm/pnpm-ci-store/<sha256-lowercase-owner/repo>/<slug>`; a standalone npm recipe uses the existing
`~/.config/ogm/npm-cache/<sha256-lowercase-owner/repo>/<slug>`. The game must provide typecheck, lint, build and test
scripts. Each check copies its seed into a disposable worktree, so game scripts cannot modify the shared cache. A
single host-wide CI slot and a systemd scope with 4 GiB memory, 512 task and 30-minute runtime limits bound each check.
The local gates run offline with public fixture inputs; they never get GitHub or API credentials. Provision the
authorized QA identity and use the tailnet preview for the app and
games origins in the existing host configuration. Do not use the public Netlify-backed origins for this proof.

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
blob store must contain the authorized bytes. The publisher checks each grant against the game's lock and verifies the
staged bytes; a lock entry alone is not a grant. Keep grant files, credentials, and private bytes off the repository and
out of fixture CI. Standalone preview and daemon hook builds still reject shared blobs without their own authorization
path; this grant enables the trusted operator publish path.

Use the registered canonical checkout path and its daemon port. The check returns the full `head` and `base` for the
subsequent steps. It tests the merge of those commits in a detached worktree, runs frozen offline install, typecheck,
lint, build, tests and the same phone and tablet boot verifier used by `gm check boot`, then rechecks the ready PR and
source. The trusted ready-check runtime is staged separately from the masked core checkout. Receipts and locks live under
`~/.local/state/ogm/standalone/<repo-hash>/<head>/<base>/` and contain no private bytes.

Deploy the matching API and CLI before installing this flow. The Executor must use a two-parent merge commit with the
checked main base as its first parent and the checked PR head as its second parent. If either moves, rerun the check;
squash and rebase merges cannot use its receipt. The isolated host must have its existing release-health and artifact
release-gate configuration enabled for this proof.

```sh
node ops/executor/standalone-ci.mjs check --slug <slug> --repo <owner/repo> --checkout <checkout> --port <port> --pr <number>
# After the Executor merges that verified PR:
node ops/executor/standalone-ci.mjs release --slug <slug> --repo <owner/repo> --checkout <checkout> --port <port> --pr <number> --head <head> --base <base> --executor <installed-executor-dir>
node ops/executor/standalone-ci.mjs qa --slug <slug> --repo <owner/repo> --checkout <checkout> --port <port> --pr <number> --head <head> --base <base>
```

Release verifies the PR's actual merge commit is on main and has the tested tree, takes the installed publisher's
game and slot locks, and passes that exact SHA and checkout to `gm publish`. The API also checks the registered binding
while filing the publish job, preventing a repository rebind until the job settles. An intent receipt keyed by game and
merged SHA prevents a duplicate publish. If the publisher reports a pending build, rerun the release command after it
settles to reconcile its recorded artifact and build without submitting again. If it stopped without a receipt,
reconcile the build and release on the host before any retry. The QA step runs the existing release-health sweep,
the targeted game-health check and `gm qa play-check`, verifies fresh iPhone and Android passes for the same
game and serving build, and records the game ID, source SHA, artifact digest, build ID, release ID and report location.
If any candidate gate fails, no publish is attempted and the previous release stays in place.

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
