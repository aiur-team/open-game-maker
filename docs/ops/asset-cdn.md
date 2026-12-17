# Asset CDN

The NUC stays the source of truth for game files. The asset CDN holds an immutable copy of every object a kept build
references, keyed `<sha256>.<ext>`, so nothing is ever invalidated or re-uploaded on demand (Kevin, 2026-12-17; #3307).
The provider is not chosen yet. Until it is, the only store is a filesystem directory, which exercises the same
publish, GC and report paths.

## Publish

When `OGM_ASSET_CDN_DIR` is set in `api.env`, every publish (`gm publish`, `ogm-publish`, builder uploads) reads the
build's `assets/cache-plan.json`, uploads each referenced object the store lacks, then HEADs every referenced object and
checks its size and SHA-256. Only then does the branch point at the new build. A failed upload or HEAD fails the job
with `cdn_<code>` (for example `cdn_upload_failed`) and the previous build stays live.

After the objects verify, publish uploads the build's manifest (`{"version":1,"entries":[{path, sha256, size, key}]}`, one
entry per cache-plan entry) at `<sha256>.json`, HEAD-verifies it, and writes its key to the build's
`.ogm-cdn-manifest`. Promotion (#3321) fetches that manifest; GC keeps it while the build is kept.

## Reference GC

`ops/bin/ogm-asset-cdn gc` rebuilds a ledger of which kept builds reference each stored object. Kept builds are the
NUC's keep set: every build whose artifact is still `present` (see `services/api/src/releases/gc.ts`). An object no kept
build references is stamped; after the grace period (default 14 days) it is listed for deletion. It is a dry run unless
`--apply` is passed, and `--apply` reads the keep set again just before deleting.

```bash
ops/bin/ogm-asset-cdn gc --db <absolute-db-path> --target-dir <cdn-dir> --ledger ~/.local/state/ogm/asset-cdn-ledger.json
```

## Storage report and budget alert

`ogm-asset-cdn-report.timer` runs hourly and prints stored GB, object count, last-24-hour egress and requests (`n/a`
until the provider adapter reads them) and the month-to-date cost. Above the monthly cap it prints and appends
`HS_ATTENTION cdn-budget: …` to the attention file.

1. Render the units with `ops/bin/ogm-host-setup.sh`.
2. Create `~/.config/ogm/env/asset-cdn.env` (mode `0600`) with `OGM_ASSET_CDN_DIR=<cdn-dir>`,
   `OGM_ASSET_CDN_MONTHLY_CAP_USD=<cap>` and `OGM_ASSET_CDN_PRICING='{"storagePerGbMonth":…,"egressPerGb":…,"freeStorageGb":…,"minimumMonthly":…}'`
   from the chosen provider's price page. Set `HS_ATTENTION` there if `qa-hook.env` does not.
3. `systemctl --user enable --now ogm-asset-cdn-report.timer`; read results with
   `journalctl --user -u ogm-asset-cdn-report.service`.

## Not built yet

Waiting on the provider choice and account: the R2 or Bunny adapter for the same `CdnTarget` calls, private and
paid-pack asset access at the edge (signed URLs or a Worker session check), and the broker and games host reading from
the CDN with the NUC as fallback.
