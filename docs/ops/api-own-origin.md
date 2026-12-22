# Public app API and asset origins

The public app is a static build on Netlify, or on Cloudflare Workers after the
[domain switch](web-deploy.md#switch-the-domain); both work as this page describes. Netlify carries only the app shell plus a same-site proxy for `/api/*` and
`/auth/*`, so session cookies and passkeys stay first-party in Safari. It never carries asset bytes (#3305): game
bytes, media and blobs come from a separate asset origin. Today that is the API's own Funnel origin on the host; the
CDN takes over after its publish pipeline lands. The game iframe still navigates to the games host and asks the app to
load its protected bytes through the broker.

## Configure the origins

| File | Name | Value |
| --- | --- | --- |
| `web.env` | `OGM_PUBLIC_APP_ORIGIN` | `https://<app-host>` |
| `web.env` | `VITE_API_ORIGIN` | empty |
| `web.env` | `OGM_API_PROXY_ORIGIN` | `https://<tailnet-host>:8443` (where `/api` and `/auth` are proxied) |
| `web.env` | `VITE_ASSET_ORIGIN` | `https://<tailnet-host>:8443` |
| `api.env` | `OGM_APP_ORIGIN` | `https://<app-host>` |
| `api.env` | `OGM_PUBLIC_ASSET_ORIGIN` | the same value as `VITE_ASSET_ORIGIN` |
| `api.env` | `OGM_PUBLIC_API_ORIGIN`, `OGM_AUTH_COOKIE_DOMAIN` | empty |

Restart the API before you publish the app. `apps/web/tools/deploy.sh` refuses to deploy when:

- `VITE_API_ORIGIN` or `OGM_PUBLIC_API_ORIGIN` is set;
- the asset origin is the app host, an alias or `*.netlify.app`;
- the asset origin differs from `api.env`;
- the generated `_redirects` would proxy any byte route.

`deploy.sh --dry-run` prints the rules:

- the alias `301!` redirects;
- `404!` for `/api/v1/artifacts/{bytes,live-bytes,preview-bytes,media,blob}/*` and `/blobs/*`;
- the `/api/*` and `/auth/*` proxies;
- the SPA fallback.

A stray byte request on the app host fails loudly instead of using Netlify bandwidth.

## How the asset origin authorizes

The asset origin is another site, so the app's cookie never reaches it. Its byte routes authorize from signed tokens
and ignore any cookie the browser sends there:

- Frame bytes (`/api/v1/artifacts/*bytes/*`) use the broker's frame binding (`x-ogm-frame-binding`).
- Media and blob URLs carry an asset pass (`?ogm_pass=`). The app fetches the pass through the proxy from
  `GET /api/v1/artifacts/asset-pass` and renews it every six hours. Each pass is valid for twelve hours.

Both tokens name the user and a digest of the session. Signing out, a revoked session, or a user grant reset ends their
access. CORS allows only `OGM_APP_ORIGIN`.

The [tailnet preview](ingress.md#internal-app-preview) and local development leave both browser origins empty and keep
their same-origin proxy and host-only sessions.

The dedicated `/_threaded/` static shell provides the cross-origin isolation headers when a threaded game needs them.
Game links keep their original route and query. The preview continues to get isolation headers through its local
web-shell authorization request.
