# Staged-manifest host patch

`gm check manifests` runs the offline half of `gm publish` asset staging: it parses `assets.lock.json`,
`loading-assets.json` and `host-media/assets.lock.json` with the publish schema and prints the publish error
(`cannot stage game assets: ...`) on failure. Open-games #1427 merged on green and then failed every Blobs publish
on a bad `derived_from` id in `loading-assets.json`.

Install after the stack checkout (`$HOME/ogm-stack`, the gm that `ogm-publish` runs) is rebuilt with this change,
while neither `og-merge.sh` nor `og-batch.sh` is running. From a copy of the executor directory, apply
`og-check-manifests.patch` with `patch --fuzz=0 -p0` (it inserts the gate above the blank-build gate line), run
`bash -n` and `shellcheck -S error` on `og-local-ci.sh`, then rename it into place. The gate runs the stack gm, not
each game's vendored copy, so it checks with exactly the schema publish uses and an old vendored gm cannot skip it.
It fails closed if the stack gm lacks `check manifests`.

Check: a PR whose `games/<g>/loading-assets.json` has `"derived_from": ["t1:pixelfrog-tiny-swords@2026-11-27"]`
must fail og-ci with `cannot stage game assets: ... invalid lock asset id`.
