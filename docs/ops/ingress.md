# Ingress

Tailscale is the whole reverse proxy and TLS story: the node `<tailnet-host>` already has a certificate and
Funnel capability on 443, 8443 and 10000. OGM takes 8443 and 10000. Port 443 and :80 serve other apps tailnet-only and
are never touched. Every OGM service binds `127.0.0.1`; Tailscale is the only public listener.

## Origin map

```
https://makeopen.games/ (www -> apex)         Netlify marketing site (apps/site): splash, /setup; app paths 302 to weaver
https://weaver.makeopen.games/                Netlify static app (OGM-070)
https://weaver.makeopen.games/api/*   -> _redirects:  /api/*   https://<tailnet-host>:8443/api/:splat   200
https://weaver.makeopen.games/auth/*  -> _redirects:  /auth/*  https://<tailnet-host>:8443/auth/:splat  200
wss://<tailnet-host>:8443/ws/rooms/*   rooms (OGM-051), token auth, no cookies      -> 127.0.0.1:$OGM_ROOMS_PORT
wss://<tailnet-host>:8443/ws/voice/*   voice host (OGM-085), token auth              -> 127.0.0.1:$OGM_VOICE_PORT
https://<tailnet-host>:8443/*          everything else: API, /blobs/*, /ws/chat SSE  -> 127.0.0.1:$OGM_PUBLIC_API_PORT
https://<tailnet-host>:10000/g/<gameId>/<buildId>/   games origin (OGM-007)         -> 127.0.0.1:$OGM_GAMES_PORT
https://<tailnet-host>/ (443) and :80  untouched (pre-existing tailnet-only serves)
```

Cookies stay first-party on `weaver.makeopen.games`: `/api/*` and `/auth/*` go through Netlify 200 rewrites. Netlify
proxies carry no WebSocket upgrades, so sockets connect to 8443 directly with short-lived tokens (OGM-011, OGM-052).

## Netlify lines (OGM-070 copies these)

`_redirects`, the retired-host and alias redirects and proxies before the SPA fallback. The repo holds no copy:
`apps/web/tools/deploy.sh` writes it into the deploy payload from `OGM_PUBLIC_APP_ORIGIN=https://weaver.makeopen.games`,
`OGM_APP_ALIAS_ORIGINS` (one `301!` line each) and `VITE_API_ORIGIN=https://<tailnet-host>:8443` in `~/.config/ogm/env/web.env`
(`apps/web/tools/redirects.mjs`):

```
https://ogm2000.netlify.app/*  https://weaver.makeopen.games/:splat  301!
/api/*  https://<tailnet-host>:8443/api/:splat  200
/auth/*  https://<tailnet-host>:8443/auth/:splat  200
/*  /index.html  200
```

`apps/web/public/_headers` adds the CSP to the `/*` block, next to today's `X-Robots-Tag: noindex, nofollow` and the
cache rules in `prototypes/studio-v0/tools/deploy.sh`:

```
/*
  Content-Security-Policy: default-src 'self'; connect-src 'self' https://<tailnet-host>:8443 wss://<tailnet-host>:8443; frame-src https://<tailnet-host>:10000; img-src 'self' data: blob: https://<tailnet-host>:8443; media-src 'self' blob: https://<tailnet-host>:8443; worker-src 'self' blob:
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
- Netlify bills proxied bandwidth and times proxied requests out, so only JSON goes through `/api` and `/auth`. Blobs,
  game bundles and sockets go direct to 8443 and 10000.
- Funnel traffic is relayed and its bandwidth is limited; large game bundles load slower from outside the tailnet.
- Without an owned domain all games share the 10000 origin (no per-game subdomains, D-GAMES-ORIGIN).

## Tailnet-only alternative

`ops/bin/ogm-ingress.sh --tailnet-only` keeps the same map reachable only from devices on the tailnet. Invites to
friends off the tailnet stop working; everything else is unchanged.

## Internal app preview

The NUC stages `apps/web` from the latest successfully rolled out main commit at `https://<tailnet-host>:8444`.
Tailscale Serve exposes it to the tailnet. The loopback preview uses the deploy's redirect and header rules and proxies
`/api` and `/auth` to `127.0.0.1:$OGM_PUBLIC_API_PORT`. For gated pages, the API checks access and the preview serves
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

## Later, with a domain

A domain would allow cloudflared or Caddy with DNS-01 and per-game subdomains. Not V1.
