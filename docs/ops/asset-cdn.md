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

The R2 token needs Object Read & Write on the bucket only. The bucket itself stays private for good (no r2.dev address, no
domain of its own): private and paid-pack objects are in it, and a hash is not authorisation. Only the games Worker
(#3324) reads it for players, and it asks for a play token. A put sends the object's SHA-256 as `x-amz-checksum-sha256`, so R2 refuses bytes that do not match,
with `Content-Type` from the extension and `Cache-Control: public, max-age=31536000, immutable`. A HEAD reads the
checksum back.

## Publish

**Not every game is uploaded.** A listed, released game goes up. A private one's build files stay on the games host, and
none of them are sent, by a publish, by a step back to an older version or by `ogm-games-upload`. When its invited players
should get it from the CDN too, put its game id into `OGM_ASSET_CDN_PRIVATE_GAMES` in `api.env` (several with commas) and
restart the API. The game stays private: the Worker refuses every file without a pass, and only people who may play it get
one. Test games, delisted games and builds of a coming game never go up; the card pictures (logo, thumbnail, smaller sizes
and trailer) of any non-test, non-delisted game do, behind a pass, via the studio's minute card loop. After changing
`OGM_ASSET_CDN_PRIVATE_GAMES`, run `ogm-games-upload` to send missing builds.

When a store is configured in `api.env`, every publish (`gm publish`, `ogm-publish`, builder uploads) reads the
build's `assets/cache-plan.json`, uploads each referenced object the store lacks, then HEADs every referenced object and
checks its size and SHA-256. Only then does the branch point at the new build. A HEAD or PUT that ends in a network
error, 429 or 5xx is repeated three times, after 0.5, 2 and 8 seconds.

If the store still fails, the build goes live anyway and this host serves it. The build's ref goes up last, so the games
Worker never sees a partly uploaded build. The API logs `cdn_upload_incomplete` with the build and `cdn_<code>`, and adds
a line to the file `OGM_ASSET_CDN_ATTENTION` names; repeat that build's upload. A build that is wrong in itself (a
missing or changed file, an unreadable plan), a missing frame runtime or a wrong CDN setup still fails the job with
`cdn_<code>`, and the previous build stays live.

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
midnight UTC. Both counts need the analytics token below; without it they show `n/a` and nothing warns. With prices set
it also writes the estimated cost to `~/.local/share/ogm/asset-cdn-report.json`, which Settings → Budget shows for
Cloudflare while no billing token is set (`docs/ops/runbook.md`, "Costs per provider").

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
the size and SHA-256, and keeps the bytes in the device cache (#3009). A refusal, miss, stall (under 4 KB in 8 s)
or wrong hash falls back to the NUC, and the rest of that frame skips the CDN. Large media
streamed by range still comes from the NUC.

Leave `VITE_ASSET_CDN_ROOT` unset (every byte from the NUC). The play-token Worker (#3324) serves only build paths, so
published builds read their blobs through `VITE_GAMES_CDN_ORIGIN` instead (below).

## Published games from the CDN (#3324)

Publish also uploads what a frame needs besides the build's own objects:

- the frame runtime (the `@gm/host` frame bundle) and the frame's entry page, which runs only the runtime it names by hash;
- the cache plan, the files the games host rewrites for a frame, and the host's own scripts
  (`services/games-host/src/frame-files.ts`). Nothing rewrites a file on the CDN, so a build keeps the scripts it was
  uploaded with;
- the file list (`<sha256>.json`): which object answers which path;
- last, the build's ref, `<sha256("ogm-build-ref\n<game>\n<build>")>.ref`, which names the list and the entry.

The keys go in the build's `.ogm-cdn-frame`, and GC keeps them while the build is kept. A host without the built bundle
fails the publish with `cdn_frame_runtime_missing`. Publish reads and hashes every object's local file, even when the store
already holds it, because the Worker serves whatever a build's list names.

An older version is uploaded before it goes live again: by Restore, by publishing an older build, and by the step back
after a failed check. If the store fails, that version goes live from this host too, with the same log and attention
lines. If the version's own files are wrong, the live version stays and the caller gets a 502 with `cdn_<code>`.

The games Worker (`services/games-cdn`) serves, below its own address:

| Path | What | Cache |
| --- | --- | --- |
| `/g/<game>/<build>/index.html` | the frame's entry page | `no-store` |
| `/g/<game>/<build>/files.json` | the file list; 204 when `have` is its hash | `no-store` |
| `/g/<game>/<build>/<sha256>.<ext>` | an object from that list | `private`, kept for good |
| `/card/<sha256>.<ext>` | a picture or the trailer of a game's card, in parts if asked | `private`, kept for good |

A published build's files never change. The one exception is the platform's frame observer
(`services/games-host/src/frame-observer.ts`, the script the games host puts into every frame), which stays current: in
`files.json` the Worker points `__ogm_frame_observer_v2.js` at its own copy, under the hash of the bytes it serves, and
nothing else in the list changes (#4535). The copy the build stored still answers, for a frame that read the list before.
So a fix to the observer reaches every published game once the Worker of that commit is deployed, with no new upload. The
Worker bundles that file and the two it imports, and `ogm-games-cdn-deploy` takes them from the commit too.

A game's files need a play token in `?t=`. `POST /api/v1/games/:id/play-token` (`{ buildId }`) signs one for that game, that
version and that user for ten minutes, after today's game-access check, with `OGM_PLAY_TOKEN_SECRET`. The Worker holds
the same value as `PLAY_TOKEN_SECRET`. Without a valid token, every address below `/g/` answers 403 before anything is
read. That goes for listed games too: their files hold paid packs. From the moment a game is made private or taken down,
nobody without access gets a new token. What somebody already has open can go on loading files for up to ten minutes
(Kevin, 2026-12-22). For two hours after a newer version came out, somebody who still plays the old one gets another token
for it by sending the last one (`held`).

When `VITE_GAMES_CDN_ORIGIN` is set, the app reads finished builds there, in the editor too. It keeps every file on the
device by its hash, asks for a new token before the old one ends, and sends no request for bytes to the games host or
the API. When the Worker can't give a build (a new fork, a build from before cache plans) or does not answer, that frame
plays from the games host. When it can't give a file later, a running game gets that file and the next ones from there,
and once a minute one file tries the Worker again. So a game still works without Cloudflare while the NUC is up, and it
gets files again after a short loss of the connection.
`VITE_ASSET_CDN_ROOT` stays unset with this Worker.

### A version that was never uploaded

The bucket holds no draft and no private game that isn't named above. For such a build the Worker asks the studio's public
API, `GET /api/v1/build-files/<game>/<build>/<file>`, and answers with its own headers (#4795). So a maker can edit on the
public address, where the games host is out of reach. The play token goes along in a header, the studio checks it again,
and it gives only files that the build's list names. Nothing is copied to the bucket. Who gets a token is decided where it
is signed: for an unreleased build, only people who may edit the game.

`ogm-games-cdn-deploy` takes the studio's address from `OGM_STUDIO_API_URL` in `api.env`. Blank, the Worker answers 404
for these builds.

A card's file (#3723) needs a pass of its own in `?t=`, which opens nothing else. The API puts it into the addresses it
lists, for people who may see the card. An address holds the file's hash and never changes, so a browser downloads each
picture once, also over many versions of the game (#4099). The Worker keeps the files in Cloudflare's cache too and says
so with `X-Ogm-Edge: hit`. The studio's list uses these addresses once `OGM_GAMES_CDN_ORIGIN` names the Worker; a file
that is not uploaded yet, which takes a minute after publishing, comes from the games host.

### What an update costs a player

A device keeps every file of a game by its hash, over all versions. So a new version costs only the files that changed.
Each publish compares the new version with the live one and logs `game_update_size`: all files, the new ones and their
bytes. If a file that did not change would be downloaded again, the publish stops with
`unchanged_files_downloaded_again` and the log names the files (#4105).

### Upload the live games

`ops/bin/ogm-games-upload` copies the live version of every such game to the store, then the versions its makers can go back to.
It sends only what is missing, so it can run again at any time, and it never deletes or downloads anything. `--live` stops
after the live versions; `--dry-run` only lists them. Run it before games first load from the CDN, and after a deploy that
changes the frame runtime or the host's scripts. A line that starts with `FAILED` names the version and the reason, and the
command then exits 1.

### Deploy the games Worker

`ops/bin/ogm-games-cdn-deploy <sha>` ships a commit that passed staging, like the app's command
([web deploy runbook](web-deploy.md)) and with the same token. It needs `OGM_PLAY_TOKEN_SECRET` and
`OGM_ASSET_CDN_R2_BUCKET` in `api.env`, takes `OGM_STUDIO_API_URL` from there if it is set, and needs
`OGM_PUBLIC_APP_ORIGIN` and `OGM_CLOUDFLARE_ACCOUNT_ID` in `web.env`.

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

- Previews, snapshots and live builds still come from the games host, and so do the pictures and trailers on the games
  page and the loading screen.
- The Worker answers no byte ranges. A file is read whole, once.
