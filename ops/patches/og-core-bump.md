# Game-scoped core bumps (#2086)

A core-bump request names the games that need the core, so only they move, rebuild and publish. A request with no
games moves every game whose core closure changed, except the held games.

Install after this change merges, while no bump, `og-merge.sh` or `og-batch.sh` is running, on top of
`ogm-auto-update-core-request.patch` (#1873):

1. Copy `auto-update.sh` to a staging file, apply `ogm-auto-update-core-games.patch` with `patch --fuzz=0`, and run
   `bash -n` on it. Do not install a patch that does not apply cleanly.
2. Install `og-core-bump.sh` and the new `core-bump-request.sh` in the Executor directory (`chmod +x`), then rename the
   staged `auto-update.sh` into place.
3. List held games in `held-games.txt` beside them, one slug per line (`#` comments allowed), for example
   `dusk-helm` while it is on `hold:after-monday`. Remove a line when its hold ends.

Requests:

- `core-bump-request.sh open-games#1401` reads the ticket's `game:<slug>` labels.
- `core-bump-request.sh <ticket> [core-sha] --game blobs [--game restorebound]` names the games directly. An explicit
  game moves even when it is held.
- `core-bump-request.sh <ticket> [core-sha]` with no games is a whole-fleet bump (game-agnostic core changes); held
  games print `kept`.

`og-core-bump.sh` prints `moved`/`kept` lines (plus `kept\t.` for the root CLI) like `bump-core.sh`, vendors the core
with `bump-core.sh --vendor-only`, runs `scripts/core-use.sh` for each moved game and writes `vendor/core.json`. On
failure it restores every game manifest, the workspace file, the lockfile and `vendor/core.json`.

Check the first game-scoped request: its PR moves only that game, og-merge logs `selection: 0` and publishes that game
once.
