# Design-parity host patch

Merge advice for core #2064. `og-design-parity.sh` runs after og-local-ci's build steps. A game whose
`review/decisions.json` names no design `source` exits at once, with no gm call. For a designed game it runs
`gm design changed <base>` from the stack gm, then `gm design parity --game <g> --screen <s> --dist dist` for each
touched screen. Differences are printed in the log and the script always exits 0: Kevin picked "Advise only" on
2026-12-08 (core #2154).

Install after this change merges, once `$HOME/ogm-stack` is rebuilt with `gm design changed` and `gm design parity`,
and while neither `og-merge.sh` nor `og-batch.sh` is running. From a copy of the executor directory, copy
`og-design-parity.sh` alongside `og-local-ci.sh` and apply `og-design-parity.patch` with `patch --fuzz=0 -p0`. The
patch's only context is the blank-build gate line, so it applies with or without `og-check-manifests.patch`. Run
`bash -n` and `shellcheck -S error` on both scripts, then rename them into place. A host that already has the
patch only needs the new `og-design-parity.sh` copied over the old one.

Check: `ops/test/design-parity.sh`. On the host, a Blobs PR that changes a designed screen's file off its design must
log `== blobs design-parity <screen> differs (advisory)` and stay green.
