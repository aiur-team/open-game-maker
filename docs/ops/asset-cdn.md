# Asset CDN

The NUC stays the only source of truth for game files. The asset CDN holds an immutable copy of every object a kept build
references, keyed `<sha256>.<ext>`, so nothing is ever invalidated or re-uploaded on demand (Kevin, 2026-12-17; #3307).
It is never a backup (Kevin, 2026-12-21): nothing reads an original back from it, no local file is deleted because it is
there, and its own clean-up touches only its copies.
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
`HS_ATTENTION cdn-budget: …` to the attention file.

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

## Published games from the CDN (#3324)

Publish also uploads what a frame needs besides the build's own objects:

- the frame runtime (`<sha256>.runtime`, the `@gm/host` frame bundle) and the frame's entry page (`<sha256>.html`), which
  pins the runtime by SRI;
- the cache plan, the files the games host rewrites for a frame, and the host's own scripts
  (`services/games-host/src/frame-files.ts`). Nothing rewrites a file on the CDN, so a build keeps the scripts it was
  uploaded with;
- the file list (`<sha256>.json`): which object answers which path;
- last, the build's ref, `<sha256("ogm-build-ref\n<game>\n<build>")>.ref`, which names the list, the entry and the runtime.

The keys go in the build's `.ogm-cdn-frame`, and GC keeps them while the build is kept. A host without the built bundle
fails the publish with `cdn_frame_runtime_missing`. Publish reads and hashes every object's local file, even when the store
already holds it, because the Worker serves whatever a build's list names.

An older version is uploaded before it goes live again: by Restore, by publishing an older build, and by the step back
after a failed check. If that upload fails, the live version stays and the caller gets a 502 with `cdn_<code>`.

The games Worker (`services/games-cdn`) serves, below its own address:

| Path | What | Token | Cache |
| --- | --- | --- | --- |
| `/g/<game>/<build>/index.html` | the frame's entry page | yes | `no-store` |
| `/g/<game>/<build>/files.json` | the file list; 204 when `have` is its hash | yes | `no-store` |
| `/g/<game>/<build>/<sha256>.<ext>` | an object from that list | yes | `private`, kept for good |
| `/frame-runtime/<sha256>.js` | the frame runtime, the same for every game | no | `public`, kept for good |
| `/card/<game>/<sha256>.<ext>` | a picture or the trailer of the game's card, in parts if asked | card pass | `private`, kept for good |

The card pass (#3723) has the token's format with `card` in place of a build. Production's API puts it into the addresses
of the pictures it lists, for people who may see the card. It opens no file of the game, and it changes once a week, so that
a browser downloads a picture once a week at most. Card files have names of their own in the store: knowing the hash of a
game's file does not help.

The token goes in `?t=`. `POST /api/v1/games/:id/play-token` (`{ buildId }`) signs one for that game, that version and that
user for an hour, after today's game-access check, with `OGM_PLAY_TOKEN_SECRET`. The Worker holds the same value as
`PLAY_TOKEN_SECRET`. Whoever has the token can use it until it ends. Without a valid one, every address below `/g/`
answers 403 before anything is read. That includes listed games: their files hold paid packs.

The app reads published builds there when `VITE_GAMES_CDN_ORIGIN` is set. It keeps every file on the device by its hash,
asks for a new token when a read fails, and sends no request for bytes to the games host or the API. When the Worker does
not hold a build (a new fork, an upload that is missing) or does not answer, that frame plays from the games host, so a
game that is missing on Cloudflare still works while the NUC is up. `VITE_ASSET_CDN_ROOT` stays unset with this Worker.

### Upload the live games

`ops/bin/ogm-games-upload` copies the live version of every game to the store, then the versions its makers can go back to.
It sends only what is missing, so it can run again at any time, and it never deletes or downloads anything. `--live` stops
after the live versions; `--dry-run` only lists them. Run it before games first load from the CDN, and after a deploy that
changes the frame runtime or the host's scripts. A line that starts with `FAILED` names the version and the reason, and the
command then exits 1.

### Deploy the games Worker

`ops/bin/ogm-games-cdn-deploy <sha>` ships a commit that passed staging, like the app's command
([web deploy runbook](web-deploy.md)) and with the same token. It needs `OGM_PLAY_TOKEN_SECRET` and
`OGM_ASSET_CDN_R2_BUCKET` in `api.env`, and `OGM_PUBLIC_APP_ORIGIN` and `OGM_CLOUDFLARE_ACCOUNT_ID` in `web.env`.

| Command | What it does |
| --- | --- |
| `ogm-games-cdn-deploy <sha> --dry-run` | bundles the Worker and checks its refusals in the local Workers runtime; needs no account |
| `ogm-games-cdn-deploy <sha>` | uploads a version, checks it on its own address with every live game, then switches to it |
| `ogm-games-cdn-deploy domain games.makeopen.games` | gives it an address; refuses one that is in use |
| `ogm-games-cdn-deploy check` | the same check on that address |
| `ogm-games-cdn-deploy rollback` | back to the version before; a second one stays there |
| `ogm-games-cdn-deploy domain off` | takes the address away |

A red check never reaches players. To change the token's secret, set the new value in `api.env`, run the command again for
the live commit, then restart the API. In between, new plays use the games host.

Then set `VITE_GAMES_CDN_ORIGIN=https://games.makeopen.games` in `web.env` and deploy the app. Only `ogm-app-deploy` reads
it, so `ogm-app-deploy rollback` puts games back on the games host. Every file a player loads is one Worker request, and
the app's Worker shares the same daily limit ([limits](web-deploy.md#limits-of-the-free-plan)).

To check a real game on this PC, without an account:

```bash
OGM_GAMES_WORKER_BUILD=<the game's dist> pnpm --filter @ogm/web exec playwright test app-worker -g 'games Worker'
```

It runs the app's Worker, the games Worker and the API together, in Chromium and in WebKit where it is installed.

## Not built yet

- Previews, snapshots, live builds and drafts still come from the games host, and so do the pictures and trailers on the
  games page and the loading screen.
- The Worker answers no byte ranges. A file is read whole, once.
