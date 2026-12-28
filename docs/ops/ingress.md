# Ingress

Tailscale provides TLS for the games, sockets and tailnet preview listeners. Every OGM service binds `127.0.0.1`.
The public app proxies `/api` and `/auth` to the `:8443` mount and reads asset bytes from it directly ([public app origins](api-own-origin.md)).

## Origin map

```
https://<marketing-host>/                   Netlify marketing site (apps/site)
https://<app-host>/                         Netlify static app
https://<app-host>/{api,auth}/*             Netlify same-site proxy -> https://<tailnet-host>:8443 (no asset bytes)
wss://<tailnet-host>:8443/ws/rooms/*   rooms (OGM-051), token auth, no cookies      -> 127.0.0.1:$OGM_ROOMS_PORT
wss://<tailnet-host>:8443/ws/voice/*   voice host (OGM-085), token auth              -> 127.0.0.1:$OGM_VOICE_PORT
https://<tailnet-host>:8443/*          everything else: API, asset origin, /ws/chat SSE -> 127.0.0.1:$OGM_PUBLIC_API_PORT
https://<tailnet-host>:10000/g/<gameId>/<buildId>/   games origin (OGM-007)         -> 127.0.0.1:$OGM_GAMES_PORT
https://<tailnet-host>/ (443) and :80  untouched (pre-existing tailnet-only serves)
```

Cookie-based requests stay on the app host through its proxy; the asset origin authorizes with signed tokens.
Sockets connect to the 8443 ingress with short-lived tokens (OGM-011, OGM-052).
[Which server answers the app](which-server-answers.md) lists it per feature, also for Cloudflare and Railway.

## Netlify routes

`apps/web/tools/deploy.sh` generates the public `_redirects` from the app origin, aliases and `OGM_API_PROXY_ORIGIN`
in `web.env`. Alias requests get a 301 to the canonical app origin, byte routes are refused, `/api` and `/auth` are
proxied, and all other app routes use the static SPA fallback.

```
<alias-origin>/*  <app-origin>/:splat  301!
/api/v1/artifacts/bytes/*  /404  404!      (also live-bytes, preview-bytes, media, blob)
/blobs/*  /404  404!
/api/*  <api-proxy-origin>/api/:splat  200
/auth/*  <api-proxy-origin>/auth/:splat  200
/*  /index.html  200
```

## Hand step (GATE-TS-OPERATOR)

The node's operator is its owner, so the service account `<user>` cannot change serve or Funnel until Kevin runs once:

```
sudo tailscale set --operator=<user>
```

Kevin also chooses Funnel (public, needed for invites) or tailnet-only.

## Script

`ops/bin/ogm-ingress.sh [--dry-run] [--off] [--tailnet-only]` reads the four ports by name from
`~/.config/ogm/env/{api,rooms,voice-host,games}.env` (grep only; the files hold secrets and are never sourced or
printed) and runs:

```
tailscale funnel --bg --yes --https=8443 http://127.0.0.1:$OGM_PUBLIC_API_PORT
tailscale funnel --bg --yes --https=8443 --set-path=/ws/rooms http://127.0.0.1:$OGM_ROOMS_PORT
tailscale funnel --bg --yes --https=8443 --set-path=/ws/voice http://127.0.0.1:$OGM_VOICE_PORT
tailscale funnel --bg --yes --https=10000 http://127.0.0.1:$OGM_GAMES_PORT
tailscale serve status
tailscale funnel status
```

- `--tailnet-only` runs the same mounts with `tailscale serve`, which also turns Funnel off on those ports. Tailscale
  1.104 sets Funnel per port on every mount, so all mounts on a port use the same command.
- `--off` removes the four mounts, newest first, with `tailscale serve --yes --https=<port> [--set-path=<path>] off`.
- `--dry-run` prints the commands with the real ports and calls nothing.
- Re-running is safe: the commands depend only on the env files and Tailscale replaces a mount in place.
- A failing command stops the run and prints the operator hand step.

`OGM_API_PORT` is the private loopback listener for internal services. Set the distinct
`OGM_PUBLIC_API_PORT` in `api.env` and point Funnel at it; that listener rejects `/internal/*`.
During rollout, update the Funnel mount before starting the new API version so the private port is
never exposed. The public API can be briefly unavailable until the new listener starts.

`ops/test/ingress.sh` pins the command set with a fake `tailscale`.

## Outside check

On this host after the hand step:

```
ops/bin/ogm-ingress.sh
```

Then from a phone with Wi-Fi off (not on the tailnet):

```
curl -sS https://<tailnet-host>:8443/healthz      # {"ok":true,...}
curl -sSI https://<tailnet-host>:10000/healthz    # 200 once OGM-007 runs
```

After deploying the API and switching Funnel to its public listener, put the signed-in QA player's `Cookie:` header in
a private file with mode `0600`, then run `ops/bin/ogm-agent-probe https://<tailnet-host>:8443 <cookie-header-file>`.
The probe verifies the player session, checks agent routes for anonymous and player denial, requires `/internal` to
return 404 through Funnel, and checks that a tokenless voice socket closes with 4401. It never prints the cookie.

Until OGM-010 serves `/healthz`, a loopback stand-in proves the path:

```
node -e "require('node:http').createServer((q,s)=>{s.setHeader('content-type','application/json');s.end(JSON.stringify({ok:true,service:'stand-in',version:'0',uptimeSec:0}))}).listen(process.env.OGM_PUBLIC_API_PORT,'127.0.0.1')"
```

With the stand-in stopped the same `curl` gets a Tailscale error, which shows nothing else answers on 8443.

## Mount paths

Unverified until the first real run: whether `--set-path=/ws/rooms` passes `/ws/rooms/...` to the upstream unchanged or
strips the prefix. The default assumption is unchanged, so rooms and voice mount under `/ws/rooms` and `/ws/voice`
themselves. Check with `nc -l 127.0.0.1 $OGM_ROOMS_PORT` and a `curl` to `/ws/rooms/x`, record the request line here,
and move the services' mount prefix if it is stripped.

## Caveats

- Funnel makes 8443 and 10000 reachable by anyone; sign-in and tokens (OGM-011, OGM-052) are the protection. Until they
  merge, run with `--tailnet-only`.
- Funnel traffic is relayed and its bandwidth is limited; large game bundles load slower from outside the tailnet.
- `/ws/rooms` on 8443 is the fallback once prod rooms run on Railway: grants use it only while `OGM_ROOMS_PUBLIC_URL`
  is unset (runbook, "Rooms cutover"). Remove the mount after the cutover is verified.
- Without an owned domain all games share the 10000 origin (no per-game subdomains, D-GAMES-ORIGIN).

## Tailnet-only alternative

`ops/bin/ogm-ingress.sh --tailnet-only` keeps the same map reachable only from devices on the tailnet. Invites to
friends off the tailnet stop working; everything else is unchanged.

## Internal app preview

The NUC stages `apps/web` from the latest successfully rolled out main commit at `https://<tailnet-host>:8444`.
Tailscale Serve exposes it to the tailnet. The loopback preview uses the build's header rules and its own routing to
proxy `/api`, `/auth` and `/blobs/sha256` to `127.0.0.1:$OGM_PUBLIC_API_PORT`. For gated pages, the API checks access and the preview serves
its own HTML. Sign in on the preview origin with the emailed link, the code in the same email, or a passkey
([netlify-proxy.md](netlify-proxy.md)). Changing `OGM_WEB_PREVIEW_ORIGIN` needs an app deploy before passkeys work
there. Google sign-in stays on the production origin.

| File | Line |
|---|---|
| `web.env` | `OGM_WEB_PREVIEW_PORT=<local port>` and `OGM_WEB_PREVIEW_ORIGIN=https://<tailnet-host>:8444` |
| `api.env` | `OGM_PREVIEW_ORIGINS=https://<tailnet-host>:8444` (sign-in; magic links asked for there open there) |
| `games.env` | add the same origin to `OGM_APP_ORIGIN` (frame-ancestors) |

### Activate on the NUC

1. Configure the env files and reload the API and games services if their env files changed. Make sure
   `ogm-web-preview.service` has been rendered by `ops/bin/ogm-host-setup.sh`.
2. Set `E` to the directory containing the running Executor updater and `STACK` to the live stack checkout. Stage the
   patch beside the updater, so the replacement is atomic. The patch expects the existing web-lag observer.

```sh
(
  stage=$(mktemp -d "$E/.web-preview-patch.XXXXXX") || exit
  trap 'rm -rf -- "$stage"' EXIT
  cp -p "$E/auto-update.sh" "$stage/auto-update.sh" &&
    patch --dry-run --batch --forward --fuzz=0 -d "$stage" -p0 < "$STACK/ops/patches/ogm-auto-update-web-preview.patch" &&
    patch --batch --forward --fuzz=0 -d "$stage" -p0 < "$STACK/ops/patches/ogm-auto-update-web-preview.patch" &&
    bash -n "$stage/auto-update.sh" &&
    cp -p "$E/auto-update.sh" "$E/auto-update.sh.pre-web-preview" &&
    mv -f "$stage/auto-update.sh" "$E/auto-update.sh"
)
```

Let the patched updater run on its normal schedule and inspect `journalctl --user -u ogm-web-preview-build.service -n 50`.
The transient unit uses
`~/.local/state/ogm/scratch/heavy-run.sh` and builds in a dedicated worktree under
`~/.local/share/ogm/web-preview/checkout`. The first run copies the generated asset inputs from the stack and
installs dependencies from the host's pnpm store. A staging failure leaves the current build live and the next pass
retries. The [public app deploy runbook](web-deploy.md) covers the separate Netlify schedule and cap.

3. After the first preview build is staged, enable and start the loopback server. Mount only the preview port so
   the existing API, rooms and games ingress stays in place. Replace `<local-port>` with `OGM_WEB_PREVIEW_PORT`.

```sh
systemctl --user enable ogm-web-preview.service
systemctl --user restart ogm-web-preview.service
tailscale serve --bg --yes --https=8444 http://127.0.0.1:<local-port>
tailscale serve status
tailscale funnel status
```

Check that 8444 points to loopback in Serve and is absent from Funnel. From a tailnet client, read
`https://<tailnet-host>:8444/ogm-build.json` and compare its `sha` with `git ls-remote origin refs/heads/main`.
Set `appPreviewOrigin` on a core source in the private [review-page config](../../tools/review-page/README.md).
For the rollout card, use the QA account to open the preview in a 390 × 844 browser, confirm `/api/v1/me` succeeds,
and feed the screenshot and preview route into the review page as a core round.

Use the existing manual stage command for a selected checkout. The next updater pass restores its deployed main
build when the preview is configured:

```sh
~/.local/state/ogm/scratch/heavy-run.sh ops/bin/ogm-web-preview build <checkout>
```

A PR head (or main while the stack checkout has stray files, which `deploy.sh` refuses): `git worktree add` it, bring in
the host-local inputs from the stack (symlink `assets-local`, `scripts/audio/.venv` and `prototypes/ui-v0/site/assets`;
copy with `cp -a --reflink=auto` the directories gitignored with a trailing slash:
`apps/web/title-town/{models,vendor}` and `prototypes/studio-v0/{art,demo,town}`), `pnpm install --frozen-lockfile
--offline`, and pass the worktree to `build`.

To turn off the preview, remove the two `OGM_WEB_PREVIEW_*` entries from `web.env`, run
`tailscale serve --yes --https=8444 off`, and disable the preview service with
`systemctl --user disable --now ogm-web-preview.service`.

### Private game chat

`VITE_PRIVATE_GAME_CONVERSATION=1` at web build time connects the editor and the game change dock to the private
conversation API. Turn it on only for a build whose API runs with `OGM_GAME_CONVERSATION=on` (the headless answer
path, #3429; see the runbook). The public app and the preview read the same value, so what is checked on the preview is
what people get; with it off, every chat message files a work ticket instead of getting an answer, so `deploy.sh`
stops a public build (#3781). An opted-in client shows a retryable error if that API is unavailable. History belongs
to the signed-in account and game branch. When the agent takes the owner's message on main as a change request,
the server starts one job for it (no confirm step); "stop" cancels it, and a refusal is said in the chat.

## Staging preview through Cloudflare Tunnel

The preview can also be reached from outside the tailnet through Cloudflare Tunnel (#3315), on `makeopen.games`
subdomains. Only two hostnames go through the tunnel. The prod API, 40xx ports and aiur dashboards never do:

```
https://preview.<domain>/          OGM sign-in, then per-game play access   -> 127.0.0.1:$OGM_WEB_PREVIEW_PORT
https://games-staging.<domain>/    the games host's grants                  -> 127.0.0.1:$OGM_GAMES_PORT
anything else                      404
```

There is no Cloudflare Access people list (Kevin 12-17): who may open the preview and its games is decided only by OGM's
own sign-in and each game's play access. Sign in on the tunnel with the emailed link or code. Passkeys keep the prod
RP ID (`makeopen.games`). `preview.makeopen.games` is a subdomain of it, so a prod passkey also signs in there, as on
the tailnet preview; the tunnel origin is not added to `/.well-known/webauthn`.

On the games hostname the grant check is the only gate. `ogm-tunnel` refuses to start unless
`OGM_ENFORCE_FRAME_ASSET_AUTH=true` is set in both `games.env` and `api.env`, so public, legacy and header-grant URLs
without a grant are refused. `apps/web/e2e/tunnel-preview.spec.ts` proves sign-in and a sandboxed game frame on the
staging subdomain in Chromium and WebKit (`pnpm --dir apps/web exec playwright test --config playwright.tunnel.config.ts`).

The preview build still frames games from `VITE_GAMES_ORIGIN` (today the Funnel `:10000` origin), because the API
serving both the app and the preview mints game URLs for one games origin. Moving the preview's frames to
`games-staging.<domain>` belongs to the Funnel cutover (#3308); until then the tunnel preview needs Funnel on.

| File | Line |
|---|---|
| `web.env` | `OGM_WEB_PREVIEW_TUNNEL_ORIGIN=https://preview.<domain>` |
| `games.env` | `OGM_GAMES_STAGING_ORIGIN=https://games-staging.<domain>`, `OGM_ENFORCE_FRAME_ASSET_AUTH=true`; add the tunnel preview origin to `OGM_APP_ORIGIN` |
| `api.env` | `OGM_ENFORCE_FRAME_ASSET_AUTH=true`; add the tunnel preview origin to `OGM_PREVIEW_ORIGINS` (sign-in, CORS, links and codes asked for there) |
| `~/.config/ogm/cloudflare/tunnel.token` | the tunnel token, mode `0600` |

- `ops/cloudflared/config.yml.tmpl` is the ingress. `ops/bin/ogm-tunnel render` prints it filled in from the env files;
  it refuses a 40xx port and any hostname that is not `preview.` or `games-staging.`.
- `ogm-cloudflared.service` (in `ogm-prod.slice`, rendered by `ops/bin/ogm-host-setup.sh`, not enabled by it) runs
  `ogm-tunnel run`: cloudflared with that config, the token file and metrics on `127.0.0.1:20241`.
- `ops/bin/ogm-tunnel audit` compares the running tunnel's ingress (cloudflared's `/config` on the metrics port) with
  the template. `ops/bin/ogm-status` runs it while the unit is active, reports drift, and reports an enabled tunnel that
  is not running.

### Turn it on

1. Kevin, in the Cloudflare dashboard: add `makeopen.games`, create a locally managed tunnel (its ingress comes from
   this config, so a dashboard route shows up as drift), and route `preview.<domain>` and `games-staging.<domain>` to it.
   Copy the tunnel token to the host.
2. Executor, on the NUC: set the env lines above, restart the API and games host, then `ops/bin/ogm-host-setup.sh` and
   `systemctl --user enable --now ogm-cloudflared`.
3. Check: `ops/bin/ogm-tunnel audit` matches; from a phone off the tailnet, `https://preview.<domain>` shows OGM's
   sign-in, and a signed-in account sees only the games it may play.

To turn it off: `systemctl --user disable --now ogm-cloudflared` and remove the tunnel origins from the env files.

## Live previews on the public address

A review card, the chat and Tasks load a preview's frame from the games origin and its files from the asset origin, with
signed grants and without cookies (#3724). None of them uses the internal preview server. When a device gets no answer
from `/healthz` on one of the two origins, the card shows a still and "This only works on the private preview."

`apps/web/e2e/live-preview-origins.spec.ts` plays every kind of preview with the app, its files and the games on
separate sites, and checks that nobody without access gets a preview or one of its files. CI runs it in Chromium. In
WebKit too: `pnpm --dir apps/web exec playwright test --config playwright.tunnel.config.ts live-preview-origins`.

## Later, with a domain

A domain would allow cloudflared or Caddy with DNS-01 and per-game subdomains. Not V1.
