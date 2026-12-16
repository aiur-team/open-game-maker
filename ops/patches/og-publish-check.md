# Pre-merge publish boundary

The patch adds `gm publish --check` to the tested tree in `og-local-ci.sh`, which both `og-batch.sh` and `og-merge.sh` use. The selection already made for CI determines the games checked. The batch path also checks each prospective merged prefix against the latest main, and runs prefix CI when its affected games were not covered by the green set. A release refusal includes its publish message and sends the still-current PR for rework. A missing policy or other host error exits 2 so it retries without reworking a ticket.

The check reads the host's registered game and profile terms from `OGM_DATA_DIR/ogm.sqlite3` in read-only mode and uses the commit service's configured blocklist. It checks that the local origin matches the game's registered repository. The merge scripts verify the repository's current visibility through GitHub and pass it to the offline CLI. The CLI inspects the committed game tree and makes no network request. Environment-file syntax that the check cannot interpret safely causes a retry. Build-artifact policies remain part of publish.

The final base comparison retries if main changes during the release check. GitHub's pull-request merge operation pins the PR head but does not atomically pin main, so another writer can still advance main after that comparison. The publisher can also pick a newer descendant of the merged commit. A server-enforced merge queue or equivalent serialization of all main writers, plus checking the actual published SHA, is needed to close these gaps.

## Install

After the core change merges, run `pnpm install --frozen-lockfile` in the stack checkout and rebuild it. Wait until no Open-Games merge or batch is running. The host must already have the affected-game selection patch installed. In a copy of the executor directory, apply `og-publish-check.patch` with `patch --batch --fuzz=0 -p0`, copy the updated `og-affected-games.ts` and executable `og-release-check.sh` beside the scripts, run `bash -n` and `shellcheck -S error` on the patched scripts, and install only if the patch applies cleanly. Restart `ogm-host-steps` after installing. Do not install this patch before the stack CLI includes `publish --check`; an old CLI causes a retry rather than a merge.

## Check

On local fixtures, a token-like value in `games/<slug>/docs` and an unregistered image over 32 KiB must each stop CI with the release message. The merge logs show `release gate` for a checked game and `release FAIL` for a refusal. CI runs the critical merge-path checks within the shared shell-test timeout; run `OGM_PUBLISH_CHECK_EXTENDED=1 bash ops/test/publish-check.sh` for the complete fault matrix even when `CI=true`. After installation, inspect the `og-publish` lines for 48 hours; that observation is still needed to close #2882.
