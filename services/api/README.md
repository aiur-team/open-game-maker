# `@ogm/api`

The platform API: Hono on private `127.0.0.1:$OGM_API_PORT` and public-ingress `127.0.0.1:$OGM_PUBLIC_API_PORT`, the only process that opens the SQLite database
(`$OGM_DATA_DIR/ogm.sqlite3`). Boot runs the `@ogm/db` migrations, then mounts every context.

Env (through `@ogm/config`): `OGM_API_PORT`, `OGM_PUBLIC_API_PORT`, `OGM_ANALYTICS_RETENTION_DAYS` (default `90`), `OGM_DATA_DIR`,
`OGM_GAMES_ROOT` (optional; defaults to the `games` directory beside `OGM_DATA_DIR`),
`OGM_GAMES_ORIGIN`, `OGM_INTERNAL_TOKEN`, `OGM_JOB_TOKEN_SECRET`, `OGM_BLOB_ROOT`, `OGM_BLOB_SIGNING_KEY`,
`OGM_PUBLIC_ORIGIN`; the auth
context adds `OGM_APP_ORIGIN`, `OGM_SESSION_SECRET`, `OGM_WS_TOKEN_SECRET` and the optional
`OGM_ALLOWED_EMAILS`, `OGM_MAINTAINER_EMAILS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SMTP_URL`, `SMTP_FROM`, `RESEND_API_KEY`, `OGM_QA_EMAILS`, `OGM_PREVIEW_ORIGINS` (see
`docs/ops/netlify-proxy.md`). Room lifecycle calls add `OGM_ROOMS_INTERNAL_URL` and `OGM_ROOMS_INTERNAL_SECRET`.
Startup requires `OGM_ARTIFACT_PROOF_SECRET` in `api.env`. Use the same key in `games.env` for authenticated asset requests.
The sign-in allow list lives in the `allowed_users` table (lowercase email, `player` / `maker` / `admin` role,
who added it, when) and admins manage it at `/settings/people`. `OGM_ALLOWED_EMAILS` and `OGM_MAINTAINER_EMAILS` are
read once, on the first start after this table exists: the allowed addresses become `maker` rows and the
maintainers become `admin` rows. After that the database is the source of truth, so editing the env lists changes
nothing and an empty table admits nobody (one `auth-allow-list-empty` warning at startup).
`OGM_MAINTAINER_EMAILS` also stays a break-glass platform role read from the environment on every boot.
Roles reach the API as `capability` (a `player` cannot create or edit) and `platformRole` (`admin` manages users),
never as hidden buttons.
Agent-facing routes require a creator session authenticated by passkey or magic link within the past 24 hours.
Commands and the Executor thread also require the configured instance owner. Players can still play and submit reports.
The public listener rejects internal paths; only the private listener serves them. See `docs/ops/ingress.md` for rollout order.
Both listeners bind `127.0.0.1` unless `OGM_LISTEN_HOST` is set; a `PORT` value replaces `OGM_PUBLIC_API_PORT`.
On Railway (#3320) the prod role runs from `services/api/Dockerfile`; `ops/bin/ogm-railway-setup` creates the service with
its volume at `/data`, and `ops/bin/ogm-railway-env` sets its variables, ports and addresses included. The image sets
`OGM_API_ROLE=prod`, listens on `::`, serves the public listener on `PORT` (8080) and keeps `OGM_API_PORT` private, reached
by rooms at `http://api.railway.internal:4300`. The blob root and VAPID key live on the volume too. The image starts as
root only to hand the `/data` mount to `node`, then runs the
API as `node`. The public listener 404s every `/internal/*` path. The studio's calls to prod (`/internal/promotions`,
`/internal/sync/identities`, #3321/#3322) reach the private listener through `ogm-prod-tunnel.service`, an SSH tunnel to
Railway: set `OGM_PROD_API_URL=http://127.0.0.1:14300` on the studio. Railway gives a service only one address of its own,
and `/internal` stays off the internet.
`ops/railway/compose-test.sh` is the local two-container check.
Prod serves only what `src/app/roles.ts` lists. Of the admin's pages that is the account list, invitations and early access.
A bug report filed on prod is stored there with its replay and starts nothing: the inbox, agents and repair jobs are on the
studio. `ops/bin/ogm-sync-identities` copies it there without the replay, and the game's owner gets a card (#3723).
A player can keep a moment of the live version there and share it; prod stores it itself, and the link stops opening once
another version is live (#3738).
Play statistics, load times and app errors are checked on prod as in the studio and kept in `prod_intake` until the same
timer has fetched them, for at most 30 days (#3738). Size and rate limits for this intake are in
`src/prod-intake/limits.ts`.
Prod's database is a copy of the studio's, so prod starts
no background worker (#3336): `src/app/studio-workers.ts` runs only in the studio role, and so does every route context
whose setup starts a loop. `test/role-workers.test.ts` boots both roles and lists every loop, so a new one fails until
its role is decided.
Temporary game-scope tickets reserve their full hard cap against the creator and the platform cap before dispatch. The reservation
stays charged for each day the worker may run, including its confirmed stop day; cleanup retains it if cancellation
cannot be confirmed. This is conservative when exact draft usage is unavailable.
The API schedules checks of active draft usage every 10 seconds (up to 16 at once) and requests cancellation if coverage is incomplete or unavailable.
Aiur can continue a running worker while usage is unavailable, so spending can exceed the reservation during detection,
cancellation, or an API outage; daemon-side fail-closed enforcement is needed to close that gap.
The API also reads `OGM_COMMIT_INTERNAL_URL`, `OGM_COMMIT_SERVICE_TOKEN`, `OGM_GAME_TEMPLATE_REF` (defaults to
`game-2d@1`), `OGM_INSTANCE_REPO` (`owner/repository` of the one repository every game's folder lives in),
`OGM_VAPID_KEY_FILE`, `OGM_VAPID_SUBJECT`, `OGM_BUILDER_WORKSPACES_ROOT` (optional), and
`OGM_CHAT_POLL_MS` (default `10000`), and `OGM_COMMAND_POLL_MS` (default `5000`).
`OGM_AIUR_ENABLED` (default `false` until aiur V1; ignored in prod, where aiur is always off) switches aiur off: the API builds no aiur client and starts no aiur
poller, aiur-only reads (core Commands, the Executor thread, the new-ticket default, a ticket's workflow when the work
runner has none) answer 200 with `source: "off"`, a game's workers list keeps its tracker half with `aiur: "off"`, a
game's build orders are empty apart from `plan`, the steps its planner filed, `GET /me/tasks` leaves out aiur's tasks
without calling itself `incomplete`, and aiur-only writes answer 409 `aiur_off`.
Game creation installs the configured template's prebuilt draft before it returns. The API's `build` script builds
those starters; a missing or invalid starter is logged and the game waits for its first agent build.
Optional `OGM_ASSETS_ROOT` (the `assets-local/` library) gives `GET /api/catalog/style-families` its pack titles and
thumbnails; without it packs are named by id. Each style set includes `requiresPrivateRepository`: creation must force
private repository visibility when it is `true`. The field is `false` only when every referenced pack resolves to a
recognized public SPDX license; `LicenseRef-*`, unknown, and missing licenses fail closed to `true`.
All generated catalogue tiles carry a private preview marker. Before serving them, the API checks that the running
commit service recognizes that marker; otherwise it serves the existing authorized preview. See
`docs/reference/local-asset-library.md` for prewarming and deployment order.

Catalogue audio peaks are generated once on first request and stored under the asset library's
`index/waveform-peaks-v1/` directory; files over five minutes or 128 MiB and unreadable files use a flat line.
The API needs `ffmpeg` and `ffprobe` on its PATH. To precompute existing audio on the library host, after building
the API run:

```sh
OGM_ASSETS_ROOT=<asset-library> node services/api/dist/catalog/waveform-backfill.js
```

The library directory must be writable for peaks to survive API restarts. A read-only library uses an in-memory cache.
The backfill reports unavailable or non-audio previews as skipped and exits nonzero when a playable file was deferred
or its cache could not be persisted; fix the cause and rerun it.

`OGM_VAPID_KEY_FILE` defaults to `~/.config/ogm/env/ogm-api.vapid.json`; the API creates the key pair with mode
`0600` on first boot. Set `OGM_VAPID_SUBJECT` to the contact email used for the Web Push `mailto:` subject.
Push requests use a 10-second socket timeout. Expired subscriptions are removed immediately; other failures are
removed after five consecutive attempts without failing the notification emitter.

Build publishing (`src/builds`): a game repo's `before_remove` hook resolves its game path, repository visibility and
asset staging audience from `GET /internal/jobs/by-ticket/:id/publish-context`. It stages lock-listed assets under
the returned `assetVisibility`, runs the game's `pnpm run build` and
`pnpm run test` in a network-off sandbox, records their results, and posts the fresh `dist/` (plus `manifest.json`,
`design/design.json`, `achievements.json`) as a gzipped ustar archive to `POST /internal/jobs/by-ticket/:id/build` with
its daemon hook secret and `x-gm-sha`. Once Aiur reports the run completed, the API registers the build, moves it to
`$OGM_GAMES_ROOT/<gameId>/<buildId>/`, writes `.complete`, switches the job's branch to it and finishes the job. A
passing main-branch build of a listed game is also released; the release transaction rechecks visibility. New-game,
feature and repair jobs stay running until then; a run with no build 30 minutes after completion fails
(`build_not_received`). A refused archive is logged as `build_upload_refused` with its reason and leaves the job
waiting; a staged build that fails to publish fails the job with the reason in the `build_publish_failed` log line.

The build chat (`/api/v1/jobs/:jobId/chat`) relays agent posts from `<workspace>/.gm/outbox/*.jsonl` under
`OGM_BUILDER_WORKSPACES_ROOT`; without it the relay stays off and the API logs the missing name. Lines of other types
go to a context's `src/<context>/outbox.ts`, which exports `type` and `handle(line, ctx)`. Production wires
`deps.registry.chatJobs` to the jobs table and `deps.registry.aiurClientFor` to the daemon directory; both stay
injectable for focused tests. Without an aiur client creator posts stay pending and nothing is polled. The trusted job
launcher must call `registerWorkspace(sqlite, jobId, workspaceRoot)` before sandbox output is accepted; unregistered
workspaces and lines naming another job are rejected.

With `OGM_GAME_CONVERSATION=on`, the API itself also answers the game owner's messages in a job's chat from the job's own
facts, whether or not a worker has started. `POST /api/v1/jobs/:jobId/chat` then returns the reply's message id as
`answering`, and the reply arrives on the chat stream, in the order the messages were sent. The message still goes to the
worker. Asking to stop the job stops it, or drops it if it is not filed yet. A message that arrives as the job ends is
answered too, but never starts new work. A message from the games origin is delivered but not answered, unless paid APIs
are on during gameplay.

## Chat attachments

`POST /api/v1/jobs/:jobId/chat/attachments` takes one raw file from the job's creator: `Content-Type` is an `image/*`
type (at most 10 MiB, re-encoded to WebP with no source metadata) or `text/plain`, `text/markdown` or
`application/json` (at most 64 KB, UTF-8, JSON must parse), and `X-File-Name` is the URI-encoded file name. It answers
`201` with a `chat.attachment.v1` object. Post the returned ids in `attachments` (at most 8) on
`POST /api/v1/jobs/:jobId/chat`; `text` may then be left out. Uploads return `400 empty_attachment`,
`413 attachment_too_large`, `415 unsupported_attachment_type`, `422 invalid_image`, `422 invalid_text`,
`422 invalid_json` or `429 rate_limited`; a post naming an id that is not the creator's unsent upload for that job
returns `422 attachment_not_found` and stores nothing.

The worker gets each file three ways: the job bundle lists it (`attachments[]`) and the after_create hook downloads it
from `/internal/jobs/by-ticket/:ticket/attachments/:id` into `.gm/inbox/attachments/`; a message posted after the
workspace is pinned copies its files there directly; and the aiur message inlines text files that fit within its
8,000 characters and sends images as authenticated message attachments. It names workspace paths when available.

Tier-3 game assets (agent-made or edited) live in the blob store, not the game repo. A game daemon puts and gets them
by sha256 at `PUT|GET /blobs/daemon/sha256/:hex` with its hook secret as the bearer (`gm assets register`
puts through `OGM_INTERNAL_URL` and `OGM_HOOK_SECRET_FILE`). A put whose body does not hash to
`:hex` returns `400 sha_mismatch`; one over `OGM_BLOB_PUT_MAX_BYTES` (default 64 MiB) returns `413 blob_too_large`; a
blob already stored answers `200` without reading the body.

Creator Commands use the same workspace pin. The API polls each active job's aiur Commands every
`OGM_COMMAND_POLL_MS`, keeps the supervisor token server-side, and writes answered or moot results under
`<workspace>/.gm/inbox/commands/` for the sandboxed `gm command wait`.

```sh
pnpm --filter @ogm/api build && pnpm --filter @ogm/api start   # or: pnpm --filter @ogm/api dev
curl -s http://127.0.0.1:$OGM_API_PORT/healthz
```

After the draft-budget migration, agent routes return `503 legacy_draft_cleanup_pending` while the API stops
ticket-backed drafts created before reservations existed. Cleanup retries until cancellation is confirmed; ordinary
play remains available. Check `draft-scope-cleanup-failed` logs and restore access to the affected daemon if it persists.

## Game ticket detail

`GET /api/v1/games/:gameId/tickets/:ticket/detail` checks ticket membership before returning the ticket summary,
dated timeline events and signed OGM media. It includes the Aiur snapshot's `version` when the daemon supplies one. The same
version may have more media on a later read as OGM finishes copying the files. Aiur timeline cursors remain server-side.

## Adding a context

Create `src/<context>/routes.ts` whose default export is a `new Hono<ApiBindings>()`. It mounts at
`/api/v1/<context>` unless it exports `prefix`; an exported `setup(deps)` runs before mounting (push a resolver onto
`deps.registry.principalResolvers`, set `deps.registry.gameResolver`, subscribe to `deps.events`). Never edit
`src/app/`. Throw `HttpError(status, code)` for errors, use `parseBody`/`parseQuery` with `@ogm/contracts` schemas, and
read the caller with `requirePrincipal(c, kinds)`.

Contexts may share an exported prefix when they own distinct routes. Auth registers the mail sender and user directory
seams; games registers its resolver and uses the injected repository provisioner.

A context that needs tables adds `packages/db/src/schema/<context>.ts`, one line in `schema/index.ts`, and a
`packages/db/migrations/<YYYYMMDDHHmmss>_<name>.sql` (hand-written, or `pnpm --filter @ogm/db generate --name <name>`).
Applied migrations are never edited.
