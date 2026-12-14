# Affected-game host patch

Install only after this change merges, while neither `og-merge.sh` nor
`og-batch.sh` is running. The executor needs Node 24 and the pinned `yaml` dependency installed in the stack's `packages/gm-cli` workspace. From a
copy of the executor directory, apply `og-affected-games.patch` with
`patch --fuzz=0 -p0`, install `og-affected-games.ts` alongside the scripts, and
run `bash -n` and `shellcheck -S error` on the three patched shell scripts.
Replace the live files by staging each new file in the executor directory and
renaming it into place, then restart `ogm-host-steps`. Do not install a patch
that does not apply cleanly to the current host scripts.

After installation, remove `publish-skip.txt` and the skip branch of
`og-publish-all.sh` (or remove the now-unused script after confirming it has no
other callers). The selection code replaces both uses in the merge pipeline.
Check the first real one-game core-pin PR: CI must select that game only, and
the merge log must show its selection and exactly one `og-publish` invocation.
