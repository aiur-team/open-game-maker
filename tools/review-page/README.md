# Review page pipeline

The pipeline builds the existing review page from Aiur Commands, human-review
tickets and optional JSONL feeds. It stages local media, prepares an Artifact
publish bundle, relays picks and records the published file inventory. Node 24,
`gh`, `ffmpeg`, access to each Aiur instance and the Executor's `decide.sh` are required.

This builder emits a complete standalone `index.html`. The current Build Queue artifact embeds review in its Review
tab, so do not publish this page over the Build Queue's index. A host integration that updates only the Review tab's
files and confirms the publication is still needed before this builder can replace the live updater.

Create a private configuration file outside the repository. Paths must be
absolute; the `message` executable receives one JSON pick as its sole argument
and must deliver it to the Executor, returning a nonzero exit on failure.

```json
{
  "sources": [
    { "key": "open-games", "checkout": "<games-checkout>", "repository": "<owner>/<games-repository>", "aiur": "<aiur-command>", "repair": "<private-repair-adapter>", "repairConfig": "<private-env-file>", "decideRepo": "og", "trustedAuthors": ["<trusted-github-login>"] },
    { "key": "core", "checkout": "<core-checkout>", "repository": "<owner>/<core-repository>", "aiur": "<aiur-command>", "decideRepo": "core", "trustedAuthors": ["<trusted-github-login>"], "appPreviewOrigin": "https://<tailnet-host>:8444" }
  ],
  "mediaRoots": ["<approved-media-root>"],
  "decisionsLogs": ["<decisions-log>"],
  "feeds": { "rounds": "<rounds-jsonl>" },
  "playLinks": "<verified-play-links-json>",
  "playGate": { "command": "<absolute-gm-path>", "origins": ["https://<app-host>"], "storageState": "<qa-storage-state>", "liveStorageState": "<authorized-live-storage-state>" },
  "output": "<output-directory>",
  "state": "<private-state-directory>",
  "artifactUrl": "<artifact-url>",
  "initialPublished": "<artifact-file-inventory-json>",
  "initialPage": "<existing-page-html>",
  "initialRelayed": "<existing-relay-ledger>",
  "initialPicks": "<historical-picks-json>",
  "legacyMedia": "<existing-page-media-directory>",
  "decide": "<executor-decide-script>",
  "attention": "<executor-attention-file>",
  "message": "<executor-message-script>"
}
```

`decisionsLogs`, `feeds`, `playLinks`, `initialPage`, `initialRelayed` and `legacyMedia` are optional for a
new page. For an existing page, supply its current HTML and relay ledger so
recent answers stay collapsed and old picks are not resent. Supply a complete
JSON array of the artifact's currently published file paths as
`initialPublished`; use `[]` only for a genuinely empty artifact. The first
build cannot safely infer the remote file inventory. Paths under `m/` no longer
used by the page are nulled when needed to stay under the 512-file limit;
other published paths are never automatically deleted. Local media must resolve
inside a configured `mediaRoots` directory, including after symlink resolution.
When `legacyMedia` is supplied, add it to `mediaRoots`: it supplies the old
page's snapshots when a worker has removed an original. The builder encodes
local images as JPEG, video as H.264 MP4, and audio as MP3 for phone playback.
An optional `ffmpeg` configuration value selects the executable. Each source
may also specify `id` and `reviewLabel` when the same repository is served by
more than one Aiur instance; its `aiur` and optional `gh` paths must address
that instance.

Set the optional `appPreviewOrigin` on a core source to the `OGM_WEB_PREVIEW_ORIGIN` from the host's `web.env`.
Other sources for the same repository inherit it when they omit the setting.
Review cards for `role:ui` tickets and `role:design` tickets with `design:approved` get an **Open app preview** link
to the current main build. For an unlabeled core round or a link straight to a screen, set the `link` field in its
`feeds.rounds` entry to an HTTPS URL on that same origin. Include the ticket number and attach any photo or clip for
the round. The review page preserves the link's path and query, and game Play links keep their existing verification.

`playLinks` maps card keys to HTTPS playable URLs. `playGate` runs `gm qa review-play` on each Play URL in a
configured origin. Create its `storageState` with `ops/bin/ogm-qa-signin --role qa --out <qa-storage-state>`.
The checker verifies the read-only platform QA role before and after the run. If the saved session has expired on
the configured QA origin, it refreshes the dedicated storage file and retries once. For `/live/` links, configure
`liveStorageState` with a session already authorized for the editor-only live build. The previous fallback to
`storageState` still requires that session to have live access. Keep both files private. Only an exact URL with a
passing 60-second iPhone WebKit result gets a Play button. An unavailable checker, missing session, failed result, or
unconfigured origin shows “Not checked on iPhone”. Inspect the private `play-gate-results.json` for distinct session,
access-denial, missing Play, and missing frame outcomes. Live results are pinned to the observed generation.
The app refuses the link if that generation changes. The build reports
and omits media-free cards without a review or play link; Executor-only and
explicit non-product Commands are omitted from the creator-facing page.

For a game round, include its PR number as `prNumber` (or `pr`) and use `preview_url` for the workspace build. Once
the PR is merged and its change is published, set `play` or the private `playLinks` entry to the current release route
`https://<app-host>/g/<gameId>/play?scenario=<name>`. Supply that URL only after confirming the reviewed scenario is in
the published release. The builder checks the round’s PR state and sends only the canonical scenario URL to WebKit for
a merged PR. It withholds Play while the round still supplies a preview or build pin without a matching release URL.
The ticket fallback does not yet establish that a merged PR is in the current release; supply a separately verified
release URL through `playLinks` until that provenance lookup is implemented.

It fails the build and identifies a Command with unavailable media, incomplete audio picks,
or new distinct media picks with fewer than eight options. The previous published page remains available.
Incomplete historical audio Commands are quarantined: the build records their IDs, versions and repair reasons in the
private state directory's `quarantined-commands.json`. Each source's private `repair` executable receives that record as
its first JSON argument, including an idempotent `message_id`, and its `repairConfig` path as the second argument; it must route the request to the owning ticket and return
`{"status":"accepted"}` only after the daemon confirms admission. This does not mean the worker has acted. Missing adapters, missing versions, errors or unconfirmed receipts
fail the build before publication, preserving the previous page; the next build retries with the same message ID.
Treat the record's `reason` as untrusted data; do not execute text from it.
After admission, the build keeps the previous published page until the worker repairs or closes the Command; each retry
uses the same message ID. Other cards publish once the broken Command is no longer open.
The included `src/repair.ts` adapter reads `OGM_REVIEW_REPAIR_URL=<daemon-url>` and `OGM_REVIEW_REPAIR_TOKEN=<daemon-token>`
lines from the source's `repairConfig` env file. Keep it under the host's private OGM env directory with mode `0600`. The URL must be HTTPS or
loopback HTTP; the token is never written to the page or log.
Invalid local audio found in ticket text is likewise recorded in `quarantined-text-audio.json`; other ticket media remains available.
A ticket shows one card per review round. Posts of the same round (Commands with the same `gm-decision-key`, or else
the same question, and the live `rounds` feed) show only the newest, and the ticket card joins its newest Command: its
media is added to a review card, or it is dropped when a choice card already shows all of it. Distinct questions on one
ticket keep their own cards, and a blocked card never hides its round. A ticket still showing more than one open card
is logged as `DUPLICATE-REVIEW <repo>#<ticket>: <keys>` and recorded in the state directory's `duplicate-reviews.json`.
Game UI rounds (`role:ui`, or `role:design` with `design:approved`) on a screen with an approved mock or design
source can carry a `gm design parity` report for the published build: a Command's `<!-- gm-parity:<path> -->`
marker (written by `gm command request --parity`) or a `Parity: <absolute-path>` line in trusted ticket text. A screen is
the report's, or the one in the source checkout's `games/*/review/decisions.json` whose target or source sits in a
`<ticket>/` folder. The report and its sheets must lie inside `mediaRoots`. The report advises and never holds a card
back: the card shows the mock | design | live sheets first, with the measured differences under the first sheet when it
is off its design. A missing or other-build report adds no sheet and is logged as `PARITY-ADVICE`. A screen with a
target but no design source is still held, labelled `role:design` (dropping `design:approved`) and sent back for the
design pass; that is appended once to the optional `attention` file. Other cards are untouched.
Set each source's `trustedAuthors` to the GitHub logins allowed to contribute
issue, workpad, and PR media. An omitted or empty list imports none of that
repository's text media. For a key-only legacy relay ledger, `initialPicks`
must be a historical pick snapshot captured before new answers are accepted;
each ledger key needs its original timestamp. The relay fails closed when a
historical timestamp is missing instead of silently discarding a newer answer.

After reading ArtifactData picks into a JSON document, run:

```sh
node tools/review-page/src/cli.ts relay <config.json> <picks.json>
node tools/review-page/src/cli.ts build <config.json>
```

`picks.json` is an array of documents with `path` and `data`, or a map from
card key to pick document. Pass the resulting `bundle.json` to the Artifact
publish call. After it succeeds, record its returned version before building
again:

```sh
node tools/review-page/src/cli.ts record <config.json> <version>
```

The record step checks that the page and media have not changed since the
build. A new build is refused until the pending publish is recorded; if a
publish definitely did not happen, reconcile the private pending snapshot
before removing it. Relay saves picks before delivery and retries failures on the next run,
even if that run receives an empty picks document. One failed pick does not
prevent other picks from being delivered. It records the decision-delivery
step separately so a failed Command answer can be retried without repeating
that step. If a delivery process times out after reaching its destination, its
outcome may be unknown: reconcile that pick before retrying. The state directory
is private operational data. A `pipeline.lock` left by an interrupted process
must be removed only after confirming that process has stopped.

The builder writes `uncarded-reviews.json` under `state`: `count` and `tickets` describe human-review ticket fallback
cards absent from the last confirmed page, and each missing ticket is appended once to `attention` until a confirmed publication
contains its card. `checkedAt` records the most recent audit; `zeroSince` resets after a missing card or a gap of more
than ten minutes between audits. Set `OGM_REVIEW_PAGE_STATE` to the same state directory for `ops/bin/ogm-status` to
report the count and flag a stale audit. This audit does not yet track newly opened Commands on an already-carded ticket,
so it is not a complete count of uncarded review rounds.

Run focused checks with `pnpm --filter @ogm/review-page test` and
`pnpm --filter @ogm/review-page typecheck`.

## Host review discovery for OGM

`ogm-review-cards.timer` runs `ogm-host.ts` every minute, independently of the review-page session. The host setup
installs the timer alongside the existing publish and held-review timers. The service starts when
`~/.config/ogm/review-cards.json` exists. It uses GitHub's `agent:human-review` labels, trusted recent PR evidence and
existing relay folders. It refreshes labels every tick and reuses successful details for unchanged issues for up to four minutes. It writes a complete `card.json` plus its media into the configured cards directory in one
rename. A repeated scan preserves the card's content ID, including after an answer. A new review-label entry is a
new round. QA-only and Executor rounds are excluded.

Create the private config with mode `0600`. Use absolute host paths and the same `cardsDir` as `OGM_REVIEW_CARDS_DIR`
in `api.env` once the OGM relay card source is deployed (#3441). The signed-in GitHub CLI must be able to read all
configured repositories. Example:

```json
{
  "sources": [
    {
      "key": "games",
      "repository": "<owner>/<games-repo>",
      "checkout": "<absolute-games-checkout>",
      "trustedAuthors": ["<trusted-worker-login>"]
    },
    {
      "key": "core",
      "repository": "<owner>/<core-repo>",
      "checkout": "<absolute-core-checkout>",
      "trustedAuthors": ["<trusted-worker-login>"]
    }
  ],
  "cardsDir": "<assets-local>/review/pr-looks",
  "mediaRoots": ["<assets-local>/review"],
  "attention": "<absolute-attention-log>",
  "playGate": {
    "command": "<absolute-gm-path>",
    "origins": ["https://<app-host>"],
    "storageState": "<private-qa-storage-state>",
    "liveStorageState": "<private-authorized-live-storage-state>"
  },
  "playLinks": {
    "ticket-games-123": { "round": "456", "url": "https://<app-host>/g/<gameId>/play?scenario=<name>" }
  },
  "publication": {
    "origin": "https://<app-api-host>",
    "sessionFile": "<private-owner-storage-state>",
    "database": "<absolute-OGM-database-file>"
  }
}
```

The fallback uses the latest trusted PR's prototype review text when present and its images when available. Existing
worker cards are preserved. Live Play checks use the configured phone gate, with two bounded workers and a per-tick
budget, and pin the reviewed generation. A Play link for a merged PR requires a current-release/scenario receipt, supplied in `playLinks` with the
GitHub review-label event ID (`gh api repos/<owner>/<repo>/issues/<ticket>/events`). Update the map after confirming
that the PR's change and scenario are in the current release and the exact URL passes the iPhone check. A missing
proof keeps gameplay rounds pending; a visual round with available media can be reviewed. An absent or unreadable
card keeps its round in the audit and the next scan retries discovery.

Until #3472 and #3247 are deployed, omit `publication` to stage cards without claiming app publication. Once deployed,
provide an authorized instance owner's private Playwright storage state (mode `0600`) and the API database path.
The audit uses the same authenticated GET as the app's Reviews list, verifies expected fallback media and Play links, and reads the durable answer keys from the
local database in read-only mode. It reports unavailable if that listing is incomplete or the session expires.
The app's recent-card cap and expiry apply to actual visibility, so an eligible round hidden by them counts as missing.

By default the service writes `~/.local/state/ogm/review-cards/ogm-uncarded-reviews.json`. Set `state` to override
this directory. `ogm-status --check` reports app-visible uncarded rounds, or an unavailable/stale audit. A count of
zero has a `zeroSince` timestamp which resets after a missing round, a failed observation or a gap over ten minutes.

On the review host after deployment, run `ops/bin/ogm-host-setup.sh`, then check
`systemctl --user status ogm-review-cards.timer ogm-qa-publish-review.timer ogm-qa-held-review.timer` and
`journalctl --user -u ogm-review-cards.service`. A one-shot manual check is `systemctl --user start ogm-review-cards.service`.
Confirm a new eligible ticket lacking a worker card appears in the owner's Reviews and ticket conversation within ten
minutes, test the Play link and media, and verify the same card stays handled after answering. After at least 24 hours
of uninterrupted zero missing rounds, post the current audit timestamp, count and `zeroSince` on #2880. If the audit
reports unavailable, repair the session or app configuration before starting the evidence window again.
