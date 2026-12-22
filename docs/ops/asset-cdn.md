# Asset CDN

The NUC stays the source of truth for game files. The asset CDN holds an immutable copy of every object a kept build
references, keyed `<sha256>.<ext>`, so nothing is ever invalidated or re-uploaded on demand (Kevin, 2026-12-17; #3307).
The provider is Cloudflare R2 (Kevin, 2026-12-17), over its S3 API. A filesystem directory is the other store: tests
and local dry runs use it, and it exercises the same publish, GC and report paths. Configure one, never both.

## Store

| Store     | Names                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------- |
| R2        | `OGM_ASSET_CDN_R2_ACCOUNT_ID`, `OGM_ASSET_CDN_R2_BUCKET`, `OGM_ASSET_CDN_R2_ACCESS_KEY_ID`, `OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY` |
| Directory | `OGM_ASSET_CDN_DIR`                                                                                                       |

The R2 token needs Object Read & Write on the bucket only. Keep the bucket private (no r2.dev or custom-domain public
access) until the play-token Worker (#3324) guards it: private and paid-pack objects are uploaded too, and a hash is not
authorisation. A put sends the object's SHA-256 as `x-amz-checksum-sha256`, so R2 refuses bytes that do not match,
with `Content-Type` from the extension and `Cache-Control: public, max-age=31536000, immutable`. A HEAD reads the
checksum back.

## Publish

When a store is configured in `api.env`, every publish (`gm publish`, `ogm-publish`, builder uploads) reads the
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
ops/bin/ogm-asset-cdn gc --db <absolute-db-path> --ledger ~/.local/state/ogm/asset-cdn-ledger.json
```

Without `--target-dir` the command uses the R2 names from its environment.

## Storage report and budget alert

`ogm-asset-cdn-report.timer` runs hourly and prints stored GB, object count, last-24-hour R2 downloads and operations,
and the estimated month-to-date storage and egress cost. Above the monthly cap it prints and appends
`HS_ATTENTION cdn-budget: …` to the attention file. It also prints how many requests the account's Workers got in 24
hours, and from 70,000 on it appends `HS_ATTENTION workers-limit: …`: at 100,000 in a day nobody can sign in until
midnight UTC. Both counts need the analytics token below; without it they show `n/a` and nothing warns.

1. Render the units with `ops/bin/ogm-host-setup.sh`.
2. Create `~/.config/ogm/env/asset-cdn.env` (mode `0600`) with the store names above, `OGM_ASSET_CDN_DIR=` blank for
   R2, `OGM_ASSET_CDN_MONTHLY_CAP_USD=<cap>` and, from the R2 price page (recheck at setup),
   `OGM_ASSET_CDN_PRICING='{"storagePerGbMonth":0.015,"egressPerGb":0,"freeStorageGb":10,"minimumMonthly":0}'`.
   Operation charges are excluded from this estimate. Set `HS_ATTENTION` there if `qa-hook.env` does not.
   For R2 usage, add `OGM_ASSET_CDN_R2_ANALYTICS_TOKEN` to this file with a separate Cloudflare token scoped to
   Account Analytics Read on the R2 account. Leave it blank until the token is provisioned.
3. `systemctl --user enable --now ogm-asset-cdn-report.timer`; read results with
   `journalctl --user -u ogm-asset-cdn-report.service`.

The [R2 analytics API](https://developers.cloudflare.com/r2/platform/metrics-analytics/) reports origin operations and
download bytes for the configured bucket. Transfers below 100 KiB and bytes served from the edge cache are outside
that bandwidth metric. Without the read-only token, usage fields show `n/a`. If the configured query fails, the
storage estimate and budget alert still run, and the report exits non-zero so the hourly failure is visible.
`--usage <file>` still supplies usage explicitly for a local fixture or another provider.

## Reading from the CDN

The app's asset broker reads a planned shared blob (`a/<sha256>.<ext>`, not html, js, mjs, css, json or svg, which the
games host may rewrite) from `VITE_ASSET_CDN_ROOT` + `<sha256>.<ext>` before asking the NUC. It sends no cookies, checks
the size and SHA-256, and keeps the bytes in the device cache (#3009). A refusal, miss, stall (8 s with no bytes, or
under 32 KB/s overall) or wrong hash falls back to the NUC, and the rest of that frame skips the CDN. Large media
streamed by range still comes from the NUC.

Leave `VITE_ASSET_CDN_ROOT` unset (every byte from the NUC). The play-token Worker (#3324) serves only build paths, so
published builds read their blobs through `VITE_GAMES_CDN_ORIGIN` instead (below).

## Prod game frames from the CDN (#3324)

Publish also uploads the frame runtime (`<sha256>.js`, the `@gm/host` frame bundle) and a static entry document
(`<sha256>.html`) that pins the runtime by SRI, then a per-build ref `<sha256("ogm-build-ref\n<game>\n<build>")>.ref`
naming the build's manifest, entry and runtime and whether anyone may play it (listed, released, not a test game). The
keys go in the build's `.ogm-cdn-frame`; GC keeps them while the build is kept. A host without the built bundle fails
the publish with `cdn_frame_runtime_missing`. Publish also reads and hashes every object's local file, even when the
store already holds it, because the Worker serves whatever a build's manifest names.

The games Worker (`services/games-cdn`, on a makeopen.games subdomain, R2 binding `BUCKET`) serves:

- `/g/<game>/<build>/index.html`: the entry, `no-store`, with the games host's bootstrap CSP and `frame-ancestors` from
  `APP_ORIGINS`;
- `/g/<game>/<build>/<sha256>.<ext>`: the runtime, or an object in that build's manifest, `immutable`.

A private build needs `?t=<play token>` for that game and build. `POST /api/v1/games/:id/play-token` (`{ buildId }`)
signs one for an hour after the game-access check, with `OGM_PLAY_TOKEN_SECRET`; the Worker holds the same value as the
secret `PLAY_TOKEN_SECRET`. A public build needs no token.

The app takes this path for published builds when `VITE_GAMES_CDN_ORIGIN` is set: it gets a token, loads the entry with
the token in the query and the bootstrap proof in the fragment, and reads hashed blobs from the build path with the
token. There is no NUC fallback on this path, and a build published before this change has no ref: leave it unset
(frames from the NUC games host) until the Worker is deployed with the bucket, secret and route and every live build
has been published again. `VITE_ASSET_CDN_ROOT` stays unset with this Worker: it serves build paths only, not
`<root><sha256>.<ext>`.

### Deploy the games Worker

**Not before #3324 is merged.** Until then the Worker gives a listed game's files to anybody with the address. #3324 also
brings a deploy command that replaces the steps below.

By hand, from the stack checkout, with the token that also deploys the app ([web deploy runbook](web-deploy.md)).
`APP_ORIGINS` in its `wrangler.toml` must be the app's address, or browsers refuse to show any game.

```bash
repo=<the stack checkout>; toml=$(mktemp -d)/wrangler.toml
pnpm --dir "$repo" --filter @ogm/games-cdn build
sed -e "s#^main = \"#&$repo/services/games-cdn/#" -e 's/REPLACE_WITH_OGM_ASSET_CDN_R2_BUCKET/<bucket>/' \
  "$repo/services/games-cdn/wrangler.toml" > "$toml"
export CLOUDFLARE_ACCOUNT_ID=<account id> WRANGLER_SEND_METRICS=false
export CLOUDFLARE_API_TOKEN=$(< ~/.config/ogm/cloudflare/workers.token)
wrangler=$repo/services/app-worker/node_modules/.bin/wrangler
"$wrangler" deploy --config "$toml" --domain games.makeopen.games
# The same value as the API's OGM_PLAY_TOKEN_SECRET, never printed:
sed -n 's/^OGM_PLAY_TOKEN_SECRET=//p' ~/.config/ogm/env/api.env | tr -d "\"'\n" |
  "$wrangler" secret put PLAY_TOKEN_SECRET --config "$toml"
```

Then set `VITE_GAMES_CDN_ORIGIN=https://games.makeopen.games` in `web.env` and deploy the app. Only `ogm-app-deploy` reads
it, so `ogm-app-deploy rollback` puts games back on the games host. Every file a player loads is one Worker request, and
the app's Worker shares the same daily limit ([limits](web-deploy.md#limits-of-the-free-plan)).

## Not built yet

- Text files (html, js, css, json) and the cache plan still come through the API frame binding, so the NUC stays in the
  path for those bytes. A game made private after publish keeps a public ref until its next publish. A token is not
  renewed: after an hour, CDN reads fall back to the NUC.
