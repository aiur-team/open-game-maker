# App and API sign-in origins

The public app serves static files on the app origin and proxies `/api/*` and `/auth/*` through Netlify to the API,
same-site. Asset bytes come from a separate asset origin; the [public app origins runbook](api-own-origin.md) covers
the settings. After the move to Cloudflare Workers ([web deploy runbook](web-deploy.md#cloudflare-workers)) the Worker
does the same on the same host, so every value below stays the same.

## Values to copy

| Where | Value |
| --- | --- |
| `api.env` | `OGM_APP_ORIGIN=https://<app-host>` for the trusted public app |
| `api.env` | `OGM_PUBLIC_ASSET_ORIGIN=https://<tailnet-host>:8443` for game bytes, media and blobs |
| Better Auth base path | `/auth` |
| Passkey RP ID | `<app-host>` (host of `OGM_APP_ORIGIN`) |
| `/.well-known/webauthn` | generated on the app from `OGM_WEB_PREVIEW_ORIGIN` so preview can use the app's passkeys |
| Google authorized JavaScript origin | `https://<app-host>` |
| Google authorized redirect URI | `https://<app-host>/auth/callback/google` |
| Magic link | `https://<app-host>/auth/magic-link/verify?token=…` (15 min, one use) |
| Sign-in code | Six digits from the same email (15 min, one use, three tries) |

Google is available when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. With Google disabled, players can
use an emailed code or magic link. Invite emails use magic links in either configuration.

## Google sign-in client (GATE-GOOGLE-OAUTH)

The operator clicks these in the Google Cloud console; the client secret is never committed, pasted into a chat or
printed in a log.

1. Open `https://console.cloud.google.com/auth/overview` in a project of your own (no billing account is needed).
2. **Branding**: app name `Open Game Maker`, your support email, and the site's authorized domain.
3. **Audience**: user type **External**, publishing status **Testing**. Add every allow-listed Google address as a
   test user: in testing mode Google refuses anyone else before the app sees them (100 test users at most). The
   allow-list at `/settings/people` still decides on top of that.
4. **Data access**: keep the default `openid`, `email` and `profile` scopes; add nothing else.
5. **Clients → Create client → Web application**. Add the app origin as an authorized JavaScript origin and the
   app's `/auth/callback/google` URL as an authorized redirect URI.
6. On the API host, edit `~/.config/ogm/env/api.env` (mode `0600`) and set `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET` from the client's download. Nothing goes in `web.env` or Netlify: the web app asks the API
   (`GET /auth/providers`) whether Google is on.
7. `systemctl --user restart ogm-api`, then check `journalctl --user -u ogm-api -n 50` shows `auth-ready` with
   `"google":true` and `curl -s https://<app-host>/auth/providers` lists `google`.

The app starts the Google flow through its `/auth` proxy. Google returns there, and the API sets the session and
redirects to the app. An address outside the allowlist is sent back to Sign-in with an error and gets no account or session.

## Signing in from a home-screen app, and the preview

iOS opens an emailed link in Safari, never in a home-screen app, and the two do not share storage. The same email
therefore carries a code to type on the sign-in screen, on whichever origin asked for it (#2948).

The preview (`OGM_PREVIEW_ORIGINS` in `api.env`) offers passkeys through WebAuthn related origins (Safari 18 and
Chrome): the browser fetches `/.well-known/webauthn` from the production origin, and the API accepts the preview origin
under the production `rpID`. It needs one app deploy after `OGM_WEB_PREVIEW_ORIGIN` changes. Anything served on a
listed origin can ask for the app's passkeys, so list only origins this host serves.

## Cookies

Public sessions use a seven-day `Secure`, `HttpOnly`, `SameSite=Lax` cookie renewed daily. It is host-only on the app
host, which the `/auth` proxy makes first-party. Tailnet preview sessions remain host-only on the preview.

## Sockets

Sockets connect to `wss://<tailnet-host>:8443` and authenticate with a token: `POST /auth/ws-token` (an `ogw1` session proof, 5 min), room grants
(OGM-050) or the voice token (OGM-085). Native or CLI callers can send `Authorization: Bearer <session token>` (the
`set-auth-token` response header) instead of the cookie.

## Request budget

The web app reduces requests when nobody is looking (`apps/web/src/lib/awake.ts`):

- A hidden tab stops every poller and closes its streams. On return, stale data is read at once.
- A visible tab untouched for two minutes stops polling too and keeps only the notification stream (and, in the
  editor, nothing else: the edit lease lapses and revives on the next touch unless someone else took it). A live voice
  call keeps the tab awake.
- Pollers in a tab being used run every 30 s or slower; short waits (a logo, a Play check, copying media) stay faster.
- The notification stream asks the browser to wait 30 s before reconnecting, and resumes from the last event id.

## Rate limits

Magic-link sends allow 10 an hour per client address (`x-nf-client-connection-ip`, which Netlify and the Cloudflare
Worker both set, then the first `x-forwarded-for` entry) and 10 an hour per email. Better Auth's own short limits count
by the same address. A caller hitting 8443 directly through Funnel can set those headers itself, so the
per-email limit is the one that holds against it.

## Age-check removal rollout

Deploy and restart the API before deploying the web app. `POST /auth/age` remains a side-effect-free `204` response so
cached copies of the old web app can cross the retired screen during the rollout; it sets no cookie and stores no age
data. After the API is live, deploy the web app and confirm Start opens email sign-in directly.

## iPhone check (after OGM-006 and OGM-070 are live)

1. Open the app in Safari, press Start, and sign in with a magic link or **Continue with Google** using an allowed
   address. Open Games and play a published game. Confirm the browser fetched game bytes from the asset origin and
   nothing under `/api/v1/artifacts/*bytes*`, `/api/v1/artifacts/media` or `/blobs` from the app host.
2. Register a passkey, sign out, then sign in with the passkey. Reload and check that the session persists.
3. On the tailnet, repeat sign-in on the preview with the emailed code and passkey. Confirm the requests and session
   cookie stay on the preview origin.
