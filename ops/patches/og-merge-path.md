# Games merge path: refuse review media, publish the merge commit

This host change (core #2407) fixes two merge-path defects seen on 2026-12-10.

1. **Review media in a game folder.** og PR #1736 committed 23 MB of mock PNGs under `games/goblin-cellar/review/1731/`.
   The release gate refused them only at publish, after the merge, so every Goblin Cellar publish failed until hotfix
   og PR #1742 (OG #1186 was the first case). `og-review-media-guard.sh` refuses a diff that adds or changes a binary
   over 32 KiB under `games/<slug>/review/` unless the game's `assets.lock.json` vendors those bytes, which is the gate's own
   rule for that folder. `og-batch.sh` runs it on each PR before merging it into the batch tree. A PR that fails is
   reworked with the file list and is not merged (`exit=1`), and the rest of the batch goes on without a bisect.
   `og-local-ci.sh` runs it on the tree it tests, which covers `og-merge.sh`. Over the last 150 Open-Games merges it
   flags only #1736 and the two Blobs design-source PRs of 2026-12-05 (#1465, #1474), which merged while the gate was
   refusing every Blobs publish.
2. **Publishing the pre-merge head.** og-merge 1725 fetched main 16 s after its merge, got the parent commit
   (f1886eb, not 240aca7e) and published Blobs without the merged flames. `og-merge.sh` and `og-batch.sh` now export
   `OG_PUBLISH_SHA`, the merge commit (for a batch, its last merge, which contains the earlier ones). `og-publish.sh`
   fetches main until it contains that commit (every 15 s, up to `OG_PUBLISH_SHA_WAIT`=300 s). If main still lacks it,
   the publish fails with an attention line instead of publishing an older main. It also never folds into another
   publish whose main lacks the merge, and its 20-minute retry keeps the variable. A hand `og-publish.sh <slug>` without
   the variable publishes main as before.

The hosted `ci.yml` in Open-Games is unchanged: og-batch's local CI is the only merge gate there, and the hosted job
is not required.

## Install

The live scripts are not in this repository; `og-merge-path.patch` is a diff against the copies running on
2026-12-10 (sha256 `og-publish.sh` c26860c6…, `og-merge.sh` a381148d…, `og-batch.sh` 3169ea61…, `og-local-ci.sh`
d84ff5fd…).

1. Wait until no `og-batch.sh`, `og-merge.sh` or `og-publish.sh` is running (`executor/procs.sh '^bash .*og-(batch|merge|publish)\.sh'`).
2. In a copy of the executor directory, apply the patch with `patch --batch --fuzz=0 -p0 < og-merge-path.patch`, copy
   `og-review-media-guard.sh` and `og-publish-sha.sh` beside the scripts (the guard executable), and run `bash -n` on
   all six files. Install only if the patch applies cleanly.
3. For each file, stage it beside its destination, run `chmod --reference=<live> <new>` (the guard gets `+x`), and `mv` it into place.
4. Restart `ogm-host-steps` so its loop runs the new `og-batch.sh`.

## Check

The next merged game PR's `og-merge-<pr>.log` shows `publish at merge <sha> or later`. Its publish log's `main` line
reads `(contains merge <sha>)`, and the ledger's `sha` for that publish contains the merge.
