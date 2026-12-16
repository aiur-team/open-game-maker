# Public app API origin

The public app is a static Netlify build. Browser JSON, auth, blob, media and authenticated game-byte requests use a
separate HTTPS origin on the same site. The game iframe still navigates to the games host. It asks the app to load its
protected bytes through the authenticated broker.

## Configure the public origin

1. Point a DNS name on the app's site at a trusted TLS ingress. Forward API requests to the public loopback listener
   `127.0.0.1:$OGM_PUBLIC_API_PORT`. Tailscale Funnel certificates cover the tailnet name, so a custom API domain
   needs its own certificate and ingress. Preserve the public API Host header, replace `X-Forwarded-For` with the
   trusted client address, and strip `X-Nf-Client-Connection-Ip` before forwarding requests.
2. Set these values in `api.env` and `web.env` on the release host. Use bare HTTPS origins without paths and a cookie
   parent domain that contains the app and API hosts. Every host under that cookie domain must be trusted with the cookie.

   | File | Name | Value |
   | --- | --- | --- |
   | `api.env` | `OGM_APP_ORIGIN` | `https://<app-host>` |
   | `api.env` | `OGM_PUBLIC_API_ORIGIN` | `https://<api-host>` |
   | `api.env` | `OGM_AUTH_COOKIE_DOMAIN` | `.<site-domain>` |
   | `web.env` | `OGM_PUBLIC_APP_ORIGIN` | `https://<app-host>` |
   | `web.env` | `VITE_API_ORIGIN` | `https://<api-host>` |

3. Restart the API before publishing the app. Check `https://<api-host>/healthz` from outside the tailnet and use the
   [sign-in checks](netlify-proxy.md) when validating the new app build. The generated public `_redirects` contains the
   host-alias redirects and SPA fallback. The public API must be ready before the web deploy.
   Refresh app tabs already open at cutover so they pick up the build that calls the direct API.

The API uses credentialed CORS for the configured app origin. The public session cookie uses `Secure`, `HttpOnly`
and `SameSite=Lax`. Local development and the [tailnet preview](ingress.md#internal-app-preview) leave the browser
API origin empty and keep their same-origin proxy and host-only sessions. Keep `OGM_PUBLIC_ORIGIN` set to the ingress
used by existing socket clients.

The dedicated `/_threaded/` static shell provides the cross-origin isolation headers when a threaded game needs them.
Game links keep their original route and query. The preview continues to get isolation headers through its local
web-shell authorization request.
