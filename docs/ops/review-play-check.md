# Review Play checks

A review card shows its Play button only after the API has run the link for 60 seconds in iPhone-size WebKit
(`services/api/src/review-rounds/play-gate.ts`).

- The check is automation, so it never uses the viewer's session (#3000). It signs in as `qa-health-admin@<app host>`
  with a session minted for that check and deleted after it, and opens the link on the first origin of `OGM_PREVIEW_ORIGINS`, not on the public
  app. Without a preview origin nothing is checked and cards read "Not checked on iPhone".
- The `ogm-web-preview` service must be running current code. Restart it if `/games` on the preview returns 503.
- A QA account's requests read earlier verdicts and never start a check.

## Check a pinned draft before sending it for review

On the API host, run `gm qa preview-play '<pinned-review-url>'` with the exact
`/g/<game-id>/review-play-test?preview=<ticket>&build=<preview-build-id>` link. Keep its `scenario` and `p.scenario`
parameters if present. The command accepts a link from the configured app or primary preview origin and always opens
it on the first `OGM_PREVIEW_ORIGINS` entry. It uses the internal API connection from `api.env`. Add `--json` for a
scripted verdict. A failed check exits nonzero. `scenarioUnchecked` means the build opened but could not confirm a
named scenario.

Play invites grant access to the game's released Play route. Unreleased preview builds require owner, editor, or
platform review access, and the preview reads require fresh sign-in proof. The command signs in as the fixed QA admin
inside the API, checks the actual Play button and game frame in iPhone-size WebKit, and revokes the session at the end
of the check. The command receives the verdict. Use the owner's iPhone Safari session for final device acceptance.
