# Reaching the API without the Netlify proxy

Every `/api` and `/auth` call is a 200 rewrite through Netlify ([netlify-proxy.md](netlify-proxy.md)), billed as a web
request plus its bandwidth. This compares the ways off it. Nothing here is set up yet: each one needs a DNS change,
which is the operator's call.

## Constraints

- Safari blocks third-party cookies, so the page and the API must share a site. A `ts.net` host cannot do that.
- Tailscale Funnel serves only `*.ts.net` names, so it cannot answer for a `makeopen.games` name.
- The session cookie is host-only on `weaver.makeopen.games`, and the passkey `rpID` and Google redirect URI name that
  host.

## Recommendation: serve the whole app from the machine that runs the API

Point `weaver.makeopen.games` at the API host through a tunnel that accepts custom domains (Cloudflare Tunnel, free
plan), and have that host serve the built web app for every path that is not `/api`, `/auth` or `/blobs`. Netlify keeps
the marketing site.

- **Cookies and sign-in do not change.** The origin is the same string as today: no CORS, no cookie `Domain`, no new
  passkey `rpID`, no Google console edit, and signed-in people stay signed in.
- **It removes the whole proxy bill**, not only API polls: media bandwidth, static files and app deploys (59 of them
  cost about 885 credits in the 12 days to 2026-12-14).
- **Work:** a static-file route with the headers `_headers` sets today, the `_redirects` web-shell paths handled
  directly, the deploy script writing to a local folder, and the tunnel unit.
- **Costs:** app availability follows the host (it already does for anything past the splash screen), traffic leaves on
  its home connection, and the `makeopen.games` zone's DNS has to move to Cloudflare if it is not there already.

## Alternative: `api.makeopen.games`, app stays on Netlify

`api.` and `weaver.` are the same site, so `SameSite=Lax` cookies are sent, but they are different origins. It needs:

- CORS with credentials on the API for `https://weaver.makeopen.games`, and `credentials: 'include'` on every `fetch`
  and `EventSource` (`withCredentials`).
- The cookie set for `Domain=makeopen.games` (Better Auth `crossSubDomainCookies`), which also sends the session to
  every other `makeopen.games` host; or sign-in moved to the `api.` host, which moves the Google redirect URI and
  re-issues every session.
- A new `connect-src`, `img-src` and `media-src` in the CSP, an absolute API base in the client, and the
  service worker's `/api/` exclusion redone.
- The game shell paths (`/g/*`, `/:slug`) still proxied by Netlify.

It still needs a tunnel or an open port with a certificate, so it costs as much to host as the recommendation and
saves less.
