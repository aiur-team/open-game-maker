# Open-Games release note check

Each PR that changes player-facing game files needs a valid `release-notes/<ticket>.json` file
added or updated in each affected game. The four internal directories at the game root are
`qa/`, `docs/`, `review/` and `tests/`. The publisher automatically omits those changes
from the changelog when they are the only changes in scope. Explicit notes and historical backfills
still use the existing note format.

A root lockfile update follows the scope of the changed game package manifests when only their
importers change and the lockfile retains its shared settings and existing package resolutions.
Shared package and vendor updates and independent lockfile changes still require classification
across games. The Executor's
generated core-pin PRs qualify as internal when their diffs are limited to the pin files and
package manifests. A core-pin PR that also changes game source needs a release note.

`og-batch.sh` checks the PR diff and the candidate merge against its first parent before including
it in a batch. Both checks prevent another PR in the batch from supplying its release note or
hiding a runtime change that the PR could otherwise merge after bisection. The
single-PR path in `og-local-ci.sh` checks the candidate merge tree before dependency installation.
Both use the trusted core CLI build to read release notes from the exact Git tree. A rejected
PR stays out of the batch and the log identifies the missing or invalid note. An unreadable
diff retries without sending a PR to rework.

Both scripts call `og-release-note-guard.sh`. It treats a `pc/core-bump-*` branch like
`executor/core-bump`, so the same pin-files-only rule applies. If the guard itself cannot run
(missing or broken core build), the PR continues unchecked: the PR log and `HS_ATTENTION` both
say `guard UNAVAILABLE`. Publishing still refuses an invalid note, and one broken core build does
not hold every game's merges. A rejected PR with no ticket to rework is reported to `HS_ATTENTION`.

The games template's CI runs the same guard on every pull request as its own check, `ogm/release-notes`
(#3981), so a pull request merged by hand shows a refused or missing note too. A games repository made
before that copies the `release_notes` job from `packages/game-repo-template/templates/instance/ci.yml`.

## Install

1. After this core PR merges, update the publisher's trusted core checkout and build
   `@ogm/gm-cli` there. Confirm the checkout configured in the host scripts has
   `packages/gm-cli/dist/release-note-guard-helper.js`.
2. With the game merge workers drained, copy the host's `og-batch.sh`, `og-local-ci.sh` and
   `og-rework.sh` to a scratch directory. Apply `og-release-note-guard.patch` there with
   `patch --batch --fuzz=0 -p0` and run `bash -n` on all three scripts. Stage the replacements
   and `og-release-note-guard.sh` beside their live paths, preserve modes, then rename into place,
   the guard first.
3. Apply `og-release-note-prompt.patch` with the same patch flags from the root of a scratch
   copy of Open-Games containing `.aiur/prompt.md`, then install that prompt for new worker runs.
4. Restart the host-steps loop. Check the game merge log for a ready gameplay PR missing its
   note, then confirm it enters the batch once its note is added. Confirm a QA-only PR enters
   the batch without a note.
