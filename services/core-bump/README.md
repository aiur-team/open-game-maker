# `@ogm/core-bump`

Keeps instance repositories and standalone games on a pinned Game Maker core. The timer compares each vendored pin
with the core branch head. Registry-backed standalone games advance to the latest complete verified registry release.
It prepares each bump in a scratch clone and opens a pull request.

The job only opens the pull request. The instance repository's own checks gate the merge, and the job never merges,
approves or force-pushes anything.

## Instance repository bumps

For each `owner/repository` in `OGM_CORE_BUMP_REPOS`:

1. Read the repository's default branch and its `vendor/core.json`.
2. Skip when the pinned `core.sha` is already the core head (`current`), when the file is not there yet (`no-pin`, which
   is what an instance repository looks like before it adopts vendoring), or when a `core-bump/` pull request is already
   open (`pull-open`, so at most one bump waits for review at a time).
3. Otherwise clone `https://github.com/<owner>/<repository>.git` at the default branch into
   `OGM_CORE_BUMP_WORK_DIR`, run `scripts/bump-core.sh <core-sha>`, and check that `vendor/core.json` now pins that
   commit. A run that does not move the pin is an error, not a pull request.
4. Commit as the App's bot user and push `core-bump/<first 12 of the core sha>`. A branch an earlier tick already
   pushed (because opening the pull request failed) is reused instead of pushed again.
5. Open a pull request whose body names both commits.

`vendor/core.json` is the instance repository's file; this job only reads `core.sha` and requires it to be a full
40-character commit id:

```json
{ "core": { "sha": "<40-character commit id>", "ref": "main" } }
```

## Standalone game bumps

A standalone game has a root `gm.manifest.json`. It uses one of these pin files:

- `vendor/core.json` for a vendored game. Its `scripts/bump-core.sh <sha>` updates the full pin, its matching inventory
  in `vendor/core/<sha12>/core.json`, the exact `file:` dependencies and `pnpm-lock.yaml`. The job checks the root
  importer and compares the archive bytes with their lockfile integrity before and after the bump. Keep the SDK and
  contracts in the pinned closure. A standalone game's scripts run without the GitHub App installation token.
  A game from the standalone template needs `STACK` in the job's environment: a clean core checkout at the target
  commit, with dependencies installed.
- `vendor/core-packages.json` for a registry game. The Executor must verify the existing public npm trusted-publisher
  workflow before switching a game to this mode. The job checks the configured scope, repository, exact package versions
  and published integrities across the recorded release set, and resolves the version suffix to the full core commit.
  It updates aliases and refreshes the lockfile with package scripts disabled, then compares the lock with the verified
  release. The host continues to supply the pinned `gm` CLI separately.

Both modes require the existing and proposed pins to agree with their manifests and committed lockfiles. If a standalone
bump branch already exists, the job fetches and compares its full tree with the verified update before reusing it.
Seed registry packages for offline builders with `scripts/sandbox/seed-store.sh --core <standalone-repo>`.

## Configuration

The unit reads `~/.config/ogm/env/core-bump.env`, and also `~/.config/ogm/env/ogm-commit.env` for the GitHub App
credentials (`GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`) so one installation covers
the instance repositories. Create the first file with:

```sh
pnpm --filter @ogm/config exec ogm-env-init core-bump
```

Then fill `OGM_CORE_BUMP_REPOS` (comma-separated `owner/repository`) and `OGM_CORE_BUMP_CORE_REPO`. Sane defaults:
`OGM_CORE_BUMP_CORE_BRANCH=main`, and `OGM_CORE_BUMP_WORK_DIR` is `~/.local/state/ogm/core-bump`. The core repository
must be public: the head commit is read without a token.

```sh
systemctl --user list-timers ogm-core-bump.timer
journalctl --user -u ogm-core-bump -f
systemctl --user start ogm-core-bump        # one tick now
```

A tick the App cannot use, or one where a script fails, exits 1 and names the repository on stdout; the next tick
retries. Clones live under the work directory and are removed and recreated per tick.
